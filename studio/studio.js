(function () {
  'use strict';
  // Public project address and publishable key. Access is decided by row rules in the database, not by this key.
  var STUDIO = { url: 'https://wurikcpajrkvmnohungl.supabase.co', key: 'sb_publishable_wq8pkmfsUhTHUAACyU9hdw_qmOX329n' };
  var sb = window.supabase.createClient(STUDIO.url, STUDIO.key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
  var $ = function (id) { return document.getElementById(id); };
  var STATUSES = ['Still talking', 'No reply', 'Booked', 'Not booked', 'I was unavailable', 'Not a real lead'];
  var JOBS = ['Courthouse Wedding', 'Elopement', 'Wedding', 'Proposal', 'Engagement', 'Maternity', 'Portrait or Family', 'Event', 'Other'];
  var SOURCES = ['Referral', 'Instagram', 'Thumbtack', 'Google search', 'Text or phone', 'Repeat client', 'Wedding vendor', 'Other'];
  var CLOSED = ['Not booked', 'I was unavailable', 'Not a real lead'];
  function isDue(l) { return !!l.follow_up_on && l.follow_up_on <= today(); }
  var FILTERS = [
    { id: 'due', label: 'Connect today', test: isDue },
    { id: 'action', label: 'Needs action', test: function (l) { return !l.status || l.status === 'Still talking'; } },
    { id: 'noreply', label: 'No reply', test: function (l) { return l.status === 'No reply'; } },
    { id: 'booked', label: 'Booked', test: function (l) { return l.status === 'Booked'; } },
    { id: 'closed', label: 'Closed', test: function (l) { return CLOSED.indexOf(l.status) > -1; } },
    { id: 'all', label: 'All', test: function () { return true; } }
  ];
  var state = { leads: [], other: [], texts: {}, biz: [], bizFilter: 'start', filter: 'action', open: {} };

  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'text') n.textContent = attrs[k];
      else if (k === 'class') n.className = attrs[k];
      else if (attrs[k] !== null && attrs[k] !== undefined && attrs[k] !== false) n.setAttribute(k, attrs[k] === true ? '' : attrs[k]);
    });
    (kids || []).forEach(function (c) { if (c) n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return n;
  }
  function money(v) { return '$' + Math.round(Number(v) || 0).toLocaleString('en-US'); }
  function today() { var d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); }
  function daysBetween(a, b) { return Math.round((Date.parse(b + 'T00:00:00') - Date.parse(a + 'T00:00:00')) / 86400000); }
  function isoDate(v) { var m = /^(\d{4}-\d{2}-\d{2})/.exec(String(v || '')); return m ? m[1] : null; }
  function niceDate(iso) { return new Date(iso + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }); }
  function digits(p) { var d = String(p || '').replace(/\D/g, ''); if (d.length === 10) d = '1' + d; return d ? '+' + d : ''; }
  function show(view) { ['login', 'app', 'denied'].forEach(function (v) { $(v).hidden = v !== view; }); }
  function say(id, text, err) { var n = $(id); n.textContent = text || ''; n.className = 'msg' + (err ? ' err' : ''); }

  // ---------- sign in ----------
  function sendLink() {
    var email = $('loginEmail').value.trim().toLowerCase(), btn = $('loginLink');
    if (!email) { say('loginMsg', 'Type your email first.', true); $('loginEmail').focus(); return; }
    btn.disabled = true; say('loginMsg', 'Sending...');
    sb.auth.signInWithOtp({ email: email, options: { shouldCreateUser: false, emailRedirectTo: window.location.origin + '/studio' } }).then(function (r) {
      btn.disabled = false;
      if (r.error && /rate|seconds/i.test(r.error.message)) say('loginMsg', 'A link was just sent. Wait a minute before asking again.', true);
      else say('loginMsg', 'If that address has access, a sign-in link is on its way. It comes from Cake Concierge (hello@cakeconcierge.com). Open it on this device.');
    });
  }
  $('loginLink').addEventListener('click', sendLink);
  $('loginForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var email = $('loginEmail').value.trim().toLowerCase(), pass = $('loginPass').value, btn = e.target.querySelector('button[type="submit"]');
    if (!pass) { sendLink(); return; }
    btn.disabled = true; say('loginMsg', 'Signing in...');
    sb.auth.signInWithPassword({ email: email, password: pass }).then(function (r) {
      btn.disabled = false;
      if (r.error) say('loginMsg', 'That email and password did not match.', true);
      else { $('loginPass').value = ''; say('loginMsg', ''); }
    });
  });
  function signOut() { sb.auth.signOut().then(function () { show('login'); }); }
  $('signOut').addEventListener('click', signOut);
  $('signOut2').addEventListener('click', signOut);

  // ---------- data ----------
  function load() {
    return Promise.all([
      sb.from('crm_users').select('user_id').limit(1),
      sb.from('pipeline').select('*').order('received_pt', { ascending: false }),
      sb.from('offline_bookings').select('*').order('id', { ascending: false }),
      sb.from('lead_text_summary').select('*'),
      sb.from('business_prospects').select('*').order('score', { ascending: false, nullsFirst: false })
    ]).then(function (r) {
      if (r[0].error || !r[0].data || !r[0].data.length) { show('denied'); return; }
      if (r[1].error || r[2].error) { show('app'); say('appMsg', 'Could not load the leads. Check the connection and reload.', true); return; }
      state.leads = r[1].data; state.other = r[2].data;
      // Her texts with website leads, copied from Messages on her Mac. Missing is fine: the cards just show less.
      state.texts = {}; if (!r[3].error && r[3].data) r[3].data.forEach(function (t) { state.texts[t.phone10] = t; });
      // The reminder: the first load of a visit opens on the people she set a connect date for, if any are due.
      if (!state.loaded && state.leads.some(isDue)) state.filter = 'due';
      // Businesses to approach. Separate from leads on purpose; if it fails to load, the rest of Studio still works.
      state.biz = !r[4].error && r[4].data ? r[4].data : [];
      state.loaded = true;
      show('app'); renderAll();
    });
  }

  // Dates that already have a booking, from any source, so a clash shows before she quotes.
  function bookedDates() {
    var m = {};
    state.leads.forEach(function (l) { var d = isoDate(l.event_date); if (l.status === 'Booked' && d) (m[d] = m[d] || []).push({ key: l.lead_key, client: l.name }); });
    state.other.forEach(function (o) { var d = isoDate(o.event_date); if (d) (m[d] = m[d] || []).push({ key: 'other:' + o.id, client: o.client }); });
    return m;
  }
  function clashFor(l, booked) {
    var d = isoDate(l.event_date); if (!d || l.status === 'Booked' || CLOSED.indexOf(l.status) > -1) return '';
    return (booked[d] || []).filter(function (b) { return b.key !== l.lead_key; }).map(function (b) { return b.client; }).join(', ');
  }

  function renderAll() { renderTiles(); renderChips(); renderCategories(); renderList(); renderUpcoming(); renderOther(); renderByJob(); renderBiz(); }

  function renderTiles() {
    var L = state.leads, booked = L.filter(function (l) { return l.status === 'Booked'; });
    var offline = state.other.reduce(function (s, o) { return s + Number(o.amount || 0); }, 0);
    var tiles = [
      [L.filter(function (l) { return !l.status; }).length, 'New, no status yet'],
      [L.filter(function (l) { return l.status === 'Still talking'; }).length, 'Still talking'],
      [booked.length + state.other.length, 'Booked, forms and other'],
      [money(booked.reduce(function (s, l) { return s + Number(l.amount || 0); }, 0) + offline), 'Booked revenue']
    ];
    var box = $('tiles'); box.textContent = '';
    tiles.forEach(function (t) { box.appendChild(el('div', { class: 'tile' }, [el('b', { text: String(t[0]) }), el('span', { text: t[1] })])); });
  }

  function renderChips() {
    var box = $('chips'); box.textContent = '';
    FILTERS.forEach(function (f) {
      var n = state.leads.filter(f.test).length;
      var b = el('button', { class: 'chip', type: 'button', 'aria-pressed': String(state.filter === f.id), text: f.label + ' (' + n + ')' });
      b.addEventListener('click', function () { state.filter = f.id; renderChips(); renderList(); });
      box.appendChild(b);
    });
  }

  function renderCategories() {
    var sel = $('fCategory'), cur = sel.value, cats = {};
    state.leads.forEach(function (l) { cats[l.category || 'Other'] = 1; });
    sel.textContent = ''; sel.appendChild(el('option', { value: '', text: 'All job types' }));
    Object.keys(cats).sort().forEach(function (c) { sel.appendChild(el('option', { value: c, text: c })); });
    sel.value = cur;
  }
  $('fCategory').addEventListener('change', renderList);
  $('fOrigin').addEventListener('change', renderList);
  $('fSearch').addEventListener('input', renderList);

  function eventNote(l) {
    var iso = isoDate(l.event_date);
    if (!iso) return l.event_date ? { text: 'Event ' + l.event_date } : null;
    var d = daysBetween(today(), iso);
    if (d < 0) return { text: 'Event was ' + niceDate(iso) };
    if (d === 0) return { text: 'Event is today', soon: true };
    return { text: 'Event ' + niceDate(iso) + ' (' + d + (d === 1 ? ' day' : ' days') + ')', soon: d <= 14 };
  }

  // One line about the text thread: who wrote last and when, or that they never answered.
  function textNote(l) {
    var t = textsFor(l); if (!t) return null;
    var day = function (v) { return niceDate(new Date(new Date(v).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)); };
    if (!t.from_me) return el('span', { class: 'soon', text: 'They texted ' + day(t.last_at) + ', no reply from you yet' });
    if (!t.from_lead) return el('span', { text: 'No answer to your ' + (t.from_me === 1 ? 'text' : t.from_me + ' texts') + ', last ' + day(t.last_sent_at) });
    return t.last_from_me ? el('span', { text: 'You texted last, ' + day(t.last_at) }) : el('span', { class: 'soon', text: 'They texted last, ' + day(t.last_at) });
  }

  function option(sel, value, label) { sel.appendChild(el('option', { value: value, text: label })); }
  function field(label, control, cls) { return el('div', { class: 'field' + (cls ? ' ' + cls : '') }, [el('label', { text: label }), control]); }

  // ---------- texts and suggested messages ----------
  function p10(l) { var d = String(l.phone || '').replace(/\D/g, ''); return d.length >= 10 ? d.slice(-10) : ''; }
  function textsFor(l) { return l.origin === 'Thumbtack' ? null : (state.texts[p10(l)] || null); }
  function addDays(n) { var d = new Date(Date.parse(today() + 'T12:00:00') + n * 86400000); return d.toISOString().slice(0, 10); }
  var JOBWORD = { 'Courthouse Wedding': 'courthouse wedding', 'Elopement': 'elopement', 'Wedding': 'wedding', 'Proposal': 'proposal', 'Engagement': 'engagement session', 'Maternity': 'maternity session', 'Portrait or Family': 'family session', 'Event': 'event' };
  var QUESTION = {
    'Courthouse Wedding': 'Is it just the ceremony, or would you like portraits around the courthouse or by the water after?',
    'Elopement': 'Have you picked a spot yet, or would you like my three favorite locations?',
    'Wedding': 'What is the venue, and what time does the ceremony start?',
    'Proposal': 'Should I stay hidden until the moment, or will they know photos are happening?',
    'Engagement': 'Do you have a location in mind, or would you like my favorite spots?'
  };
  // The conversation steps from the lead playbook. Each is filled in for the lead so she has as little as possible to
  // type; [brackets] are only for things that are hers to decide (hours, price). Prices are never filled in for her.
  // next = days until the next follow-up once this one is sent (null = the last one: clear the date, mark No reply).
  var SCRIPTS = [
    { id: 'first', label: 'First message', when: 'A new lead you have not written to yet.', next: 1, text: function (c) {
      return 'Hi ' + c.name + '! This is Khrystyna Skotte. ' + c.congrats + " I'd love to photograph your " + c.job + (c.date ? ' on ' + c.date : '') + '.' +
        '\n\nFor [hours] of coverage my rate is [price]. That includes professionally edited, high-resolution photos in a private online gallery.' +
        '\n\nHere is some of my recent work so you can see what yours would look like: ' + c.link +
        '\n\nOne question so I can plan it properly: ' + c.question +
        "\n\nIf it's easier, I can call you for 10 minutes today or tomorrow. What time works?"; } },
    { id: 'day1', label: 'No answer: next day', when: 'They did not answer your first message. Send this the next day.', next: 2, text: function (c) {
      return 'Hi ' + c.name + '! I wanted to share a few more recent photos so you can picture yours: https://www.khrystynaskotte.com/portfolio\n\nAny questions ' + (c.date ? 'about ' + c.date + ' ' : '') + 'I can answer?'; } },
    { id: 'day3', label: 'No answer: day 3', when: 'Still no answer two days after that.', next: 4, text: function (c) {
      return 'Hi ' + c.name + ", I'm setting my " + (c.month || 'next few weeks') + ' calendar this week. Would you like me to pencil in ' + (c.date || 'a date') + ' for you while you decide?'; } },
    { id: 'day7', label: 'No answer: day 7 (last one)', when: 'Still no answer after a week. This is the last message. The lead is then marked No reply.', next: null, text: function (c) {
      return 'Hi ' + c.name + ", I haven't heard back, so I'll assume plans changed and " + (c.date ? 'release ' + c.date : 'close out your inquiry') + ". If you still need a photographer, just reply and I'll take care of you. " + (c.wedding ? 'Congratulations again!' : 'All the best!'); } },
    { id: 'quotes', label: 'They said "I need to think"', when: 'Also for "we are comparing quotes" or "I will talk to my fiance".', next: 2, text: function (c) {
      return "Totally understand, it's a big decision. What matters most to you: the price, the style of the photos, or how the day runs?" +
        "\n\nI'm happy to send a few reviews from past " + (c.wedding ? 'couples' : 'clients') + ', or call you for 10 minutes to answer anything.' +
        '\n\nI can hold ' + (c.date || 'your date') + ' for you until ' + c.holdDay + ' with no obligation. Want me to do that?'; } },
    { id: 'price1', label: 'They asked for a lower price', when: 'Ask their budget before you offer a new price.', next: 1, text: function () { return 'Thank you, that means a lot! What budget were you hoping to stay near?'; } },
    { id: 'price2', label: 'They told you their budget', when: 'Offer less time for their budget, or your price with a day to sign by.', next: 2, text: function (c) {
      return "I can't do [hours] for [their budget], but here is what I can do for it: [shorter option]." +
        "\n\nIf you'd rather keep the full [hours], I can do [price] if we get the contract signed by " + c.holdDay + '. Which would you prefer?'; } },
    { id: 'yes', label: 'They said yes', when: 'They want to book. Send this right away, then the contract within the hour.', next: 1, text: function (c) {
      return "Wonderful, I'm so excited to work with you! To lock in " + (c.date || 'your date') + " I need two things: a signed contract and a 50% retainer. The balance is due on the day. What's the best email? I'll send both within the hour."; } }
  ];
  var PAGE = { 'Courthouse Wedding': 'courthouse-wedding', 'Elopement': 'elopements', 'Wedding': 'weddings', 'Proposal': 'proposals', 'Engagement': 'engagement-session', 'Maternity': 'maternity' };
  function scriptContext(l) {
    var iso = isoDate(l.event_date), cat = l.category || 'Other', wedding = ['Courthouse Wedding', 'Elopement', 'Wedding', 'Proposal', 'Engagement'].indexOf(cat) > -1;
    var first = String(l.name || '').trim().split(/\s+/)[0] || 'there';
    return { name: first.charAt(0).toUpperCase() + first.slice(1), job: JOBWORD[cat] || 'session', wedding: wedding,
      congrats: wedding ? 'Congratulations!' : cat === 'Maternity' ? 'Congratulations on your pregnancy!' : 'Thank you so much for reaching out!',
      question: QUESTION[cat] || 'How many people, and what is the one photo you most want to walk away with?',
      date: iso && iso >= today() ? new Date(iso + 'T12:00:00').toLocaleDateString('en-US', { month: 'long', day: 'numeric' }) : '',
      month: iso && iso >= today() ? new Date(iso + 'T12:00:00').toLocaleDateString('en-US', { month: 'long' }) : '',
      link: 'https://www.khrystynaskotte.com/' + (PAGE[cat] || 'portfolio'),
      holdDay: new Date(addDays(2) + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long' }) };
  }
  // Which step is next: by how many texts she has sent when we can see them, else by whether she logged a contact.
  function nextStep(l) {
    var t = textsFor(l), n = t ? t.from_me : (l.last_contact_at || l.last_reply_sent_on ? 1 : 0);
    return n === 0 ? 'first' : n === 1 ? 'day1' : n === 2 ? 'day3' : 'day7';
  }
  function copyText(text, done) {
    function fallback() { var a = el('textarea', {}); a.value = text; document.body.appendChild(a); a.select(); try { document.execCommand('copy'); } catch (e) {} document.body.removeChild(a); done(); }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, fallback); else fallback();
  }
  // The suggested message for this lead, editable, with Copy, Text it, and Sent (which sets the next connect date).
  function scriptBox(l, onSent) {
    var c = scriptContext(l), tel = l.origin === 'Thumbtack' ? '' : digits(l.phone);
    var pick = el('select', { 'aria-label': 'Which message' }); SCRIPTS.forEach(function (s) { option(pick, s.id, s.label); }); pick.value = nextStep(l);
    var box = el('textarea', { class: 'scripttext', 'aria-label': 'Suggested message' });
    var hint = el('p', { class: 'muted small' });
    var sms = tel ? el('a', { class: 'btn ghost', text: 'Text it' }) : null;
    var copy = el('button', { type: 'button', class: 'btn ghost', text: 'Copy' }), sent = el('button', { type: 'button', class: 'btn', text: 'I sent it' }), said = el('span', { class: 'saved', role: 'status' });
    function cur() { return SCRIPTS.filter(function (s) { return s.id === pick.value; })[0]; }
    function link() { if (sms) sms.setAttribute('href', 'sms:' + tel + '?&body=' + encodeURIComponent(box.value)); }
    function fill() { box.value = cur().text(c); hint.textContent = 'Use when: ' + cur().when; box.rows = Math.min(16, Math.max(3, Math.ceil(box.value.length / 30) + (box.value.match(/\n/g) || []).length)); said.textContent = ''; link(); }
    pick.addEventListener('change', fill); box.addEventListener('input', link);
    copy.addEventListener('click', function () { copyText(box.value, function () { said.textContent = 'Copied.'; }); });
    sent.addEventListener('click', function () {
      if (/\[[^\]]+\]/.test(box.value) && !window.confirm('The message still has [brackets] to fill in. Mark it as sent anyway?')) return;
      // Logged so reply and booking rates can be compared before and after these scripts. Never blocks the save.
      sb.from('lead_script_log').insert({ lead_key: String(l.lead_key), script: cur().id }).then(function () {}, function () {});
      onSent(cur());
    });
    fill();
    return el('div', { class: 'script' }, [el('label', { text: 'Suggested message' }), pick, hint, box,
      el('p', { class: 'muted small', text: 'Change anything you like and fill in the [brackets]. Send it, then tap "I sent it" so Studio reminds you when to write again.' }),
      el('div', { class: 'save' }, [copy, sms, sent, said])]);
  }
  function threadBox(l) {
    var t = textsFor(l); if (!t) return null;
    var list = el('div', { class: 'thread' }, [el('p', { class: 'muted small', text: 'Loading texts...' })]);
    sb.from('lead_texts').select('from_me,body,sent_at').eq('phone10', t.phone10).order('sent_at', { ascending: true }).limit(200).then(function (r) {
      list.textContent = '';
      if (r.error || !r.data) { list.appendChild(el('p', { class: 'muted small', text: 'Could not load the texts.' })); return; }
      r.data.forEach(function (m) {
        var when = new Date(m.sent_at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
        list.appendChild(el('div', { class: 'bubble ' + (m.from_me ? 'me' : 'them') }, [el('span', { class: 'when', text: (m.from_me ? 'You' : 'Them') + ', ' + when }), el('span', { text: m.body || '[empty]' })]));
      });
      list.scrollTop = list.scrollHeight;
    });
    return el('div', { class: 'threadwrap' }, [el('label', { text: 'Texts (' + t.messages + ')' }), list]);
  }

  function leadCard(l, booked) {
    var clash = clashFor(l, booked || {});
    var received = String(l.received_pt || '').slice(0, 10), ago = received ? daysBetween(received, today()) : null, ev = eventNote(l);
    var statusClass = !l.status ? 'new' : l.status === 'Booked' ? 'booked' : CLOSED.indexOf(l.status) > -1 ? 'closed' : '';
    var meta = el('div', { class: 'meta' }, [
      el('span', { class: 'cat', text: l.category || 'Other' }),
      l.origin && l.origin !== 'Website' ? el('span', { class: 'tt', text: l.origin }) : null,
      clash ? el('span', { class: 'soon', text: 'Already booked that day: ' + clash }) : null,
      ev ? el('span', { class: ev.soon ? 'soon' : '', text: ev.text }) : null,
      l.follow_up_on ? el('span', { class: isDue(l) ? 'soon' : '', text: l.follow_up_on === today() ? 'Connect today' : (isDue(l) ? 'Connect was due ' : 'Connect on ') + niceDate(l.follow_up_on) }) : null,
      ago !== null ? el('span', { text: ago === 0 ? 'Inquired today' : 'Inquired ' + ago + (ago === 1 ? ' day ago' : ' days ago') }) : null,
      l.contact_method ? el('span', { text: 'Prefers ' + String(l.contact_method).toLowerCase() }) : null,
      l.origin === 'Thumbtack' && l.last_contact_at ? el('span', { text: 'You messaged ' + niceDate(l.last_contact_at) }) : null,
      textNote(l),
      l.status === 'Booked' && Number(l.amount) ? el('span', { text: money(l.amount) }) : null
    ]);
    var card = el('details', { class: 'card' }, [el('summary', {}, [
      el('div', { class: 'line1' }, [el('span', { class: 'name', text: l.name || 'No name' }), el('span', { class: 'status ' + statusClass, text: l.status || 'New' })]), meta])]);
    if (state.open[l.lead_key]) card.open = true;
    card.addEventListener('toggle', function () { state.open[l.lead_key] = card.open; if (card.open && !card.dataset.built) { card.dataset.built = '1'; card.appendChild(leadBody(l)); } });
    if (card.open) { card.dataset.built = '1'; card.appendChild(leadBody(l)); }
    return card;
  }

  function leadBody(l) {
    var tel = digits(l.phone), actions = el('div', { class: 'actions' }, [
      tel ? el('a', { href: 'sms:' + tel, text: 'Text' }) : null,
      tel ? el('a', { href: 'tel:' + tel, text: 'Call' }) : null,
      l.email ? el('a', { href: 'mailto:' + encodeURIComponent(l.email).replace('%40', '@'), text: 'Email' }) : null]);
    var facts = el('dl', { class: 'facts' });
    var tt = l.origin === 'Thumbtack';
    [[tt ? 'Thumbtack phone' : 'Phone', l.phone], ['Email', l.email], [tt ? 'Area' : 'Venue', l.venue], ['Guests', l.guest_count], ['Planner', l.planner], [tt ? 'Schedule' : 'Coverage', l.coverage],
     [tt ? 'Event type' : 'They chose', l.visitor_type], ['Came from', l.source], ['Form on', l.form_page], ['Sent the form', l.submissions > 1 ? l.submissions + ' times' : null], ['Instagram', l.handle],
     ['Thumbtack estimate', tt && l.thumbtack_estimate !== null ? money(l.thumbtack_estimate) : null], ['Lead cost', tt && l.lead_cost !== null ? '$' + Number(l.lead_cost).toFixed(2) : null],
     ['Messages', tt && l.messages ? l.messages + ', last from ' + (l.last_message_from === 'Business' ? 'you' : 'the customer') + ' on ' + niceDate(l.last_message_on) : null]].forEach(function (f) {
      if (f[1] === null || f[1] === undefined || f[1] === '') return;
      facts.appendChild(el('dt', { text: f[0] })); facts.appendChild(el('dd', { text: String(f[1]) }));
    });
    var status = el('select', {}); option(status, '', 'New, no status yet'); STATUSES.forEach(function (s) { option(status, s, s); }); status.value = l.status || '';
    var job = el('select', {}); option(job, '', 'Not booked yet'); JOBS.forEach(function (j) { option(job, j, j); }); job.value = l.booked_category || '';
    var price = el('input', { type: 'number', min: '0', step: '1', inputmode: 'numeric', placeholder: 'e.g. 900' }); if (Number(l.amount)) price.value = Math.round(Number(l.amount));
    var contact = el('input', { type: 'date' }); contact.value = l.last_contact_at || '';
    var todayBtn = el('button', { type: 'button', class: 'btn ghost', text: 'Today' }); todayBtn.addEventListener('click', function () { contact.value = today(); });
    var follow = el('input', { type: 'date' }); follow.value = l.follow_up_on || '';
    var clearBtn = el('button', { type: 'button', class: 'btn ghost', text: 'Clear' }); clearBtn.addEventListener('click', function () { follow.value = ''; });
    var note = el('textarea', { placeholder: 'What happened, what is next' }); note.value = l.outcome_note || '';
    var save = el('button', { type: 'submit', class: 'btn', text: 'Save' }), saved = el('span', { class: 'saved', role: 'status' });
    var form = el('form', { class: 'edit' }, [field('Status', status), field('Job booked', job), field('Price ($)', price),
      field('Last contacted', el('div', { class: 'with-btn' }, [contact, todayBtn])), field('Need to connect on', el('div', { class: 'with-btn' }, [follow, clearBtn])), field('Notes', note, 'wide'), el('div', { class: 'save wide' }, [save, saved])]);
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var isBooked = status.value === 'Booked';
      if (isBooked && !(Number(price.value) > 0)) { saved.textContent = 'Add the price for a booked job.'; saved.className = 'saved err'; price.focus(); return; }
      if (isBooked && !job.value) { saved.textContent = 'Pick the job booked.'; saved.className = 'saved err'; job.focus(); return; }
      var tt = l.origin === 'Thumbtack', row = { status: status.value || null, booked: isBooked, amount: isBooked ? Number(price.value) : 0,
        booked_category: job.value || null, note: note.value.trim() || null, last_contact_at: contact.value || null, follow_up_on: follow.value || null, updated_at: new Date().toISOString() };
      save.disabled = true; saved.textContent = 'Saving...'; saved.className = 'saved';
      var hand = String(l.lead_key).indexOf('m:') === 0, write;
      if (hand) write = sb.from('manual_leads').update(row).eq('id', Number(String(l.lead_key).slice(2))).select('id');
      else { if (tt) row.negotiation_id = l.negotiation_id; else row.inquiry_id = l.inquiry_id;
        write = sb.from(tt ? 'thumbtack_outcomes' : 'lead_outcomes').upsert(row, { onConflict: tt ? 'negotiation_id' : 'inquiry_id' }); }
      write.then(function (r) {
        if (hand && !r.error && !(r.data && r.data.length)) r = { error: true };
        save.disabled = false;
        if (r.error) { saved.textContent = 'Not saved. Try again.'; saved.className = 'saved err'; return; }
        l.status = row.status; l.booked = row.booked; l.amount = row.amount; l.booked_category = row.booked_category; l.outcome_note = row.note; l.last_contact_at = row.last_contact_at; l.follow_up_on = row.follow_up_on;
        renderTiles(); renderChips(); renderList(); renderUpcoming(); renderByJob();
      });
    });
    var open = l.status !== 'Booked' && CLOSED.indexOf(l.status) === -1;
    var script = open ? scriptBox(l, function (s) {
      var soonEvent = isoDate(l.event_date) && daysBetween(today(), isoDate(l.event_date)) <= 14;
      contact.value = today();
      if (s.next === null) { follow.value = ''; status.value = 'No reply'; } else follow.value = addDays(soonEvent ? 1 : s.next);
      if (form.requestSubmit) form.requestSubmit(); else save.click();
    }) : null;
    return el('div', { class: 'body' }, [actions, facts, l.message ? el('p', { class: 'message', text: l.message }) : null,
      tt && l.last_message ? el('p', { class: 'message last', text: 'Latest message, from ' + (l.last_message_from === 'Business' ? 'you' : 'the customer') + ':\n' + l.last_message }) : null, threadBox(l), script, form]);
  }

  function renderList() {
    var f = FILTERS.filter(function (x) { return x.id === state.filter; })[0], cat = $('fCategory').value, org = $('fOrigin').value, q = $('fSearch').value.trim().toLowerCase(), booked = bookedDates();
    var rows = state.leads.filter(function (l) {
      if (!f.test(l)) return false;
      if (cat && (l.category || 'Other') !== cat) return false;
      if (org && l.origin !== org) return false;
      if (q && [l.name, l.phone, l.email, l.venue, l.handle, l.outcome_note].join(' ').toLowerCase().indexOf(q) === -1) return false;
      return true;
    });
    if (state.filter === 'due') rows.sort(function (a, b) { return a.follow_up_on < b.follow_up_on ? -1 : a.follow_up_on > b.follow_up_on ? 1 : 0; });
    var box = $('list'); box.textContent = '';
    $('count').textContent = rows.length + (rows.length === 1 ? ' lead' : ' leads');
    rows.forEach(function (l) { box.appendChild(leadCard(l, booked)); });
    if (!rows.length) box.appendChild(el('p', { class: 'muted', text: 'Nothing here.' }));
  }

  // ---------- other bookings ----------
  function otherForm(o) {
    o = o || {};
    var client = el('input', { type: 'text', required: true, maxlength: '120' }); client.value = o.client || '';
    var source = el('select', {}); option(source, '', 'Choose one'); SOURCES.forEach(function (s) { option(source, s, s); });
    if (o.source && SOURCES.indexOf(o.source) === -1) option(source, o.source, o.source); source.value = o.source || '';
    var job = el('select', {}); option(job, '', 'Choose one'); JOBS.forEach(function (j) { option(job, j, j); }); job.value = o.category || '';
    var price = el('input', { type: 'number', min: '0', step: '1', inputmode: 'numeric', required: true }); if (Number(o.amount)) price.value = Math.round(Number(o.amount));
    var booked = el('input', { type: 'date' }); booked.value = o.booked_at || '';
    var event = el('input', { type: 'date' }); event.value = o.event_date || '';
    var note = el('textarea', {}); note.value = o.note || '';
    var save = el('button', { type: 'submit', class: 'btn', text: 'Save' }), saved = el('span', { class: 'saved', role: 'status' });
    var form = el('form', { class: 'edit' }, [field('Client', client), field('How they found us', source), field('Job booked', job), field('Price ($)', price),
      field('Date booked', booked), field('Event date', event), field('Notes', note, 'wide'), el('div', { class: 'save wide' }, [save, saved])]);
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var row = { client: client.value.trim(), source: source.value || null, category: job.value || null, amount: Number(price.value) || 0,
        booked_at: booked.value || null, event_date: event.value || null, note: note.value.trim() || null, updated_at: new Date().toISOString() };
      save.disabled = true; saved.textContent = 'Saving...'; saved.className = 'saved';
      var q = o.id ? sb.from('offline_bookings').update(row).eq('id', o.id).select() : sb.from('offline_bookings').insert(row).select();
      q.then(function (r) {
        save.disabled = false;
        if (r.error || !r.data || !r.data.length) { saved.textContent = 'Not saved. Try again.'; saved.className = 'saved err'; return; }
        if (o.id) state.other = state.other.map(function (x) { return x.id === o.id ? r.data[0] : x; }); else state.other.unshift(r.data[0]);
        renderTiles(); renderUpcoming(); renderOther(); renderByJob();
      });
    });
    return form;
  }
  function renderOther() {
    var box = $('otherList'); box.textContent = '';
    state.other.forEach(function (o) {
      var card = el('details', { class: 'card' }, [el('summary', {}, [
        el('div', { class: 'line1' }, [el('span', { class: 'name', text: o.client }), el('span', { class: 'status booked', text: money(o.amount) })]),
        el('div', { class: 'meta' }, [el('span', { class: 'cat', text: o.category || 'Job type not set' }), o.source ? el('span', { text: o.source }) : null,
          o.event_date ? el('span', { text: 'Event ' + niceDate(o.event_date) }) : null])])]);
      card.addEventListener('toggle', function () { if (card.open && !card.dataset.built) { card.dataset.built = '1'; card.appendChild(el('div', { class: 'body' }, [otherForm(o)])); } });
      box.appendChild(card);
    });
  }
  $('addOther').addEventListener('click', function () {
    var box = $('otherList'); if (box.firstChild && box.firstChild.dataset && box.firstChild.dataset.fresh) return;
    var card = el('div', { class: 'card', 'data-fresh': '1' }, [el('div', { class: 'body' }, [otherForm()])]);
    box.insertBefore(card, box.firstChild); card.querySelector('input').focus();
  });

  // ---------- upcoming shoots ----------
  // Every booked job with a date from today on, soonest first: booked leads and the bookings added by hand.
  function longDate(iso) { return new Date(iso + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }); }
  function shoots() {
    var rows = [];
    state.leads.forEach(function (l) { if (l.status === 'Booked') rows.push({ date: isoDate(l.event_date), client: l.name || 'No name', job: l.booked_category || l.category || 'Other',
      amount: l.amount, place: l.origin === 'Thumbtack' ? null : l.venue, via: l.origin || 'Website', lead: l }); });
    state.other.forEach(function (o) { rows.push({ date: isoDate(o.event_date), client: o.client, job: o.category || 'Job type not set', amount: o.amount, place: null, via: o.source, other: o }); });
    return rows;
  }
  function shootCard(s, sameDay) {
    var d = s.date ? daysBetween(today(), s.date) : null;
    var pill = d === null ? 'No date' : d === 0 ? 'Today' : d === 1 ? 'Tomorrow' : 'In ' + d + ' days';
    var also = sameDay.filter(function (x) { return x !== s; }).map(function (x) { return x.client; }).join(', ');
    var card = el('details', { class: 'card' }, [el('summary', {}, [
      el('div', { class: 'line1' }, [el('span', { class: 'name', text: s.date ? longDate(s.date) : s.client }), el('span', { class: 'status' + (d !== null && d <= 14 ? ' new' : ''), text: pill })]),
      el('div', { class: 'meta' }, [s.date ? el('span', { class: 'cat', text: s.client }) : null, el('span', { text: s.job }), Number(s.amount) ? el('span', { text: money(s.amount) }) : null,
        s.place ? el('span', { text: s.place }) : null, s.via ? el('span', { text: s.via }) : null, also ? el('span', { class: 'soon', text: 'Also that day: ' + also }) : null])])]);
    card.addEventListener('toggle', function () { if (card.open && !card.dataset.built) { card.dataset.built = '1'; card.appendChild(s.lead ? leadBody(s.lead) : el('div', { class: 'body' }, [otherForm(s.other)])); } });
    return card;
  }
  function renderUpcoming() {
    var all = shoots(), t = today(), byDay = {};
    var soon = all.filter(function (s) { return s.date && s.date >= t; }).sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    var undated = all.filter(function (s) { return !s.date; });
    soon.forEach(function (s) { (byDay[s.date] = byDay[s.date] || []).push(s); });
    var box = $('upcomingList'); box.textContent = '';
    $('upcomingCount').textContent = soon.length + (soon.length === 1 ? ' upcoming shoot' : ' upcoming shoots');
    soon.forEach(function (s) { box.appendChild(shootCard(s, byDay[s.date])); });
    if (!soon.length) box.appendChild(el('p', { class: 'muted', text: 'No booked shoots with a date from today on.' }));
    if (undated.length) {
      box.appendChild(el('p', { class: 'muted small', text: 'Booked with no event date yet (' + undated.length + '). Open one to add the date.' }));
      undated.forEach(function (s) { box.appendChild(shootCard(s, [])); });
    }
  }
  $('addUpcoming').addEventListener('click', function () {
    var box = $('upcomingList'); if (box.firstChild && box.firstChild.dataset && box.firstChild.dataset.fresh) return;
    var card = el('div', { class: 'card', 'data-fresh': '1' }, [el('div', { class: 'body' }, [otherForm()])]);
    box.insertBefore(card, box.firstChild); card.querySelector('input').focus();
  });

  // ---------- by job type ----------
  function renderByJob() {
    var rows = {}, order = [];
    function row(k) { if (!rows[k]) { rows[k] = { leads: 0, booked: 0, rev: 0 }; order.push(k); } return rows[k]; }
    state.leads.forEach(function (l) {
      row(l.category || 'Other').leads++;
      if (l.status === 'Booked') { var b = row(l.booked_category || l.category || 'Other'); b.booked++; b.rev += Number(l.amount || 0); }
    });
    state.other.forEach(function (o) { var b = row(o.category || 'Job type not set'); b.booked++; b.rev += Number(o.amount || 0); });
    order.sort(function (a, b) { return rows[b].rev - rows[a].rev || rows[b].leads - rows[a].leads; });
    var t = el('table', {}, [el('thead', {}, [el('tr', {}, ['Job type', 'Leads', 'Booked', 'Revenue'].map(function (h) { return el('th', { text: h }); }))])]);
    var body = el('tbody'), tot = { leads: 0, booked: 0, rev: 0 };
    order.forEach(function (k) { var r = rows[k]; tot.leads += r.leads; tot.booked += r.booked; tot.rev += r.rev;
      body.appendChild(el('tr', {}, [el('td', { text: k }), el('td', { text: String(r.leads) }), el('td', { text: String(r.booked) }), el('td', { text: money(r.rev) })])); });
    body.appendChild(el('tr', {}, [el('td', { text: 'Total' }), el('td', { text: String(tot.leads) }), el('td', { text: String(tot.booked) }), el('td', { text: money(tot.rev) })]));
    t.appendChild(body);
    var src = {}, so = [];
    function srow(k) { if (!src[k]) { src[k] = { leads: 0, booked: 0, rev: 0 }; so.push(k); } return src[k]; }
    state.leads.forEach(function (l) { var r = srow(l.origin || 'Website'); r.leads++; if (l.status === 'Booked') { r.booked++; r.rev += Number(l.amount || 0); } });
    state.other.forEach(function (o) { var r = srow('No form'); r.booked++; r.rev += Number(o.amount || 0); });
    var t2 = el('table', {}, [el('thead', {}, [el('tr', {}, ['Came through', 'Leads', 'Booked', 'Revenue'].map(function (h) { return el('th', { text: h }); }))])]), b2 = el('tbody'), st = { leads: 0, booked: 0, rev: 0 };
    so.forEach(function (k) { var r = src[k]; st.leads += r.leads; st.booked += r.booked; st.rev += r.rev;
      b2.appendChild(el('tr', {}, [el('td', { text: k }), el('td', { text: String(r.leads) }), el('td', { text: String(r.booked) }), el('td', { text: money(r.rev) })])); });
    b2.appendChild(el('tr', {}, [el('td', { text: 'Total' }), el('td', { text: String(st.leads) }), el('td', { text: String(st.booked) }), el('td', { text: money(st.rev) })]));
    t2.appendChild(b2);
    var box = $('byJob'); box.textContent = '';
    box.appendChild(el('div', { class: 'tablewrap' }, [t]));
    box.appendChild(el('div', { class: 'tablewrap second' }, [t2]));
    box.appendChild(el('p', { class: 'muted small', text: 'Leads counts what people asked about. Booked and revenue use the job actually booked, and include bookings with no form.' }));
  }

  // ---------- businesses to approach ----------
  // Scored by ads-data/outreach/signals/prospects.py. She changes only status, dates, the monthly amount and notes.
  var BIZ_STATUS = ['Not contacted', 'Messaged', 'Replied', 'Free shoot booked', 'Paying client', 'Not interested', 'Not a fit'];
  var BIZ_HOME = ['La Jolla', 'Del Mar', 'Solana Beach', 'Encinitas', 'Carlsbad', 'Cardiff', 'Cardiff By The Sea', 'Leucadia', 'Rancho Santa Fe'];
  var BIZ_PARTS = [['need', 'Need', 35], ['able_to_pay', 'Able to pay', 25], ['timing', 'Timing', 25], ['reachable', 'Reachable', 15]];
  function bizFresh(b) { return b.status === 'Not contacted' && b.score !== null; }
  function bizStart() { return state.biz.filter(function (b) { return bizFresh(b) && b.score >= 55; }).slice(0, 10); }
  var BIZ_FILTERS = [
    { id: 'start', label: 'Start here', rows: bizStart },
    { id: 'due', label: 'Contact today', test: function (b) { return !!b.next_contact_on && b.next_contact_on <= today(); } },
    { id: 'fresh', label: 'Not contacted', test: bizFresh },
    { id: 'talking', label: 'In progress', test: function (b) { return ['Messaged', 'Replied', 'Free shoot booked'].indexOf(b.status) > -1; } },
    { id: 'won', label: 'Paying', test: function (b) { return b.status === 'Paying client'; } },
    { id: 'closed', label: 'Closed', test: function (b) { return b.status === 'Not interested' || b.status === 'Not a fit'; } },
    { id: 'held', label: 'Left out', test: function (b) { return b.score === null && b.status === 'Not contacted'; } }
  ];
  function bizRows(f) { return f.rows ? f.rows() : state.biz.filter(f.test); }
  function renderBizChips() {
    var box = $('bizChips'); box.textContent = '';
    BIZ_FILTERS.forEach(function (f) {
      var b = el('button', { class: 'chip', type: 'button', 'aria-pressed': String(state.bizFilter === f.id), text: f.label + ' (' + bizRows(f).length + ')' });
      b.addEventListener('click', function () { state.bizFilter = f.id; renderBiz(); });
      box.appendChild(b);
    });
  }
  function webLink(u) { return /^https?:\/\//i.test(u || '') ? u : null; }
  function bizBody(b) {
    var tel = digits(b.phone), site = webLink(b.website), map = webLink(b.maps_url), look = b.signals && b.signals.licence ? webLink(b.signals.licence.lookup) : null;
    var actions = el('div', { class: 'actions' }, [
      b.instagram ? el('a', { href: 'https://www.instagram.com/' + encodeURIComponent(b.instagram) + '/', target: '_blank', rel: 'noopener', text: 'Instagram' }) : null,
      site ? el('a', { href: site, target: '_blank', rel: 'noopener', text: 'Website' }) : null,
      b.email ? el('a', { href: 'mailto:' + encodeURIComponent(b.email).replace('%40', '@'), text: 'Email' }) : null,
      tel ? el('a', { href: 'tel:' + tel, text: 'Call' }) : null,
      map ? el('a', { href: map, target: '_blank', rel: 'noopener', text: 'Map' }) : null,
      look ? el('a', { href: look, target: '_blank', rel: 'noopener', text: 'Licence record' }) : null]);
    var why = el('ul', { class: 'why' }); (b.reasons || []).forEach(function (r) { if (r) why.appendChild(el('li', { text: r })); });
    var parts = b.score_parts ? el('p', { class: 'muted small', text: BIZ_PARTS.map(function (p) { return p[1] + ' ' + (b.score_parts[p[0]] || 0) + ' of ' + p[2]; }).join(' · ') }) : null;
    var facts = el('dl', { class: 'facts' });
    [['What to offer', b.offer], ['Left out because', b.excluded_reason], ['Address', b.address], ['Email', b.email], ['Phone', b.phone], ['Found through', b.source]].forEach(function (f) {
      if (!f[1]) return; facts.appendChild(el('dt', { text: f[0] })); facts.appendChild(el('dd', { text: String(f[1]) }));
    });
    var status = el('select', {}); BIZ_STATUS.forEach(function (s) { option(status, s, s); }); status.value = b.status;
    var contact = el('input', { type: 'date' }); contact.value = b.last_contact_at || '';
    var todayBtn = el('button', { type: 'button', class: 'btn ghost', text: 'Today' }); todayBtn.addEventListener('click', function () { contact.value = today(); });
    var next = el('input', { type: 'date' }); next.value = b.next_contact_on || '';
    var clearBtn = el('button', { type: 'button', class: 'btn ghost', text: 'Clear' }); clearBtn.addEventListener('click', function () { next.value = ''; });
    var amount = el('input', { type: 'number', min: '0', step: '1', inputmode: 'numeric', placeholder: 'Only once they pay' }); if (Number(b.monthly_amount)) amount.value = Math.round(Number(b.monthly_amount));
    var note = el('textarea', { placeholder: 'Who you spoke to, what they said, what is next' }); note.value = b.note || '';
    var save = el('button', { type: 'submit', class: 'btn', text: 'Save' }), saved = el('span', { class: 'saved', role: 'status' });
    var form = el('form', { class: 'edit' }, [field('Status', status), field('Paying per month ($)', amount),
      field('Last contacted', el('div', { class: 'with-btn' }, [contact, todayBtn])), field('Contact again on', el('div', { class: 'with-btn' }, [next, clearBtn])), field('Notes', note, 'wide'), el('div', { class: 'save wide' }, [save, saved])]);
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var row = { status: status.value, last_contact_at: contact.value || null, next_contact_on: next.value || null, monthly_amount: Number(amount.value) > 0 ? Number(amount.value) : null,
        note: note.value.trim() || null, updated_at: new Date().toISOString() };
      save.disabled = true; saved.textContent = 'Saving...'; saved.className = 'saved';
      sb.from('business_prospects').update(row).eq('id', b.id).select('id').then(function (r) {
        save.disabled = false;
        if (r.error || !r.data || !r.data.length) { saved.textContent = 'Not saved. Try again.'; saved.className = 'saved err'; return; }
        Object.keys(row).forEach(function (k) { b[k] = row[k]; });
        delete state.open['biz:' + b.id]; renderBiz();
      });
    });
    return el('div', { class: 'body' }, [actions, el('label', { text: 'Why this one' }), why, parts, facts, form]);
  }
  function bizCard(b) {
    var cls = b.status === 'Paying client' ? 'booked' : b.status === 'Not interested' || b.status === 'Not a fit' || b.score === null ? 'closed' : b.status === 'Not contacted' ? 'new' : '';
    var due = b.next_contact_on && b.next_contact_on <= today();
    var card = el('details', { class: 'card' }, [el('summary', {}, [
      el('div', { class: 'line1' }, [el('span', { class: 'name' }, [b.score !== null ? el('span', { class: 'score' + (b.score >= 75 ? ' top' : ''), text: String(b.score) }) : null, b.name]), el('span', { class: 'status ' + cls, text: b.score === null && b.status === 'Not contacted' ? 'Left out' : b.status })]),
      el('div', { class: 'meta' }, [el('span', { class: 'cat', text: (b.kind || 'business').replace(/^./, function (c) { return c.toUpperCase(); }) }), b.city ? el('span', { text: b.city }) : null,
        b.source !== 'Target list' ? el('span', { class: 'tt', text: b.source }) : null,
        b.next_contact_on ? el('span', { class: due ? 'soon' : '', text: (due ? 'Contact was due ' : 'Contact on ') + niceDate(b.next_contact_on) }) : null,
        b.offer ? el('span', { text: b.offer }) : b.excluded_reason ? el('span', { text: b.excluded_reason }) : null])])]);
    var key = 'biz:' + b.id;
    if (state.open[key]) card.open = true;
    card.addEventListener('toggle', function () { state.open[key] = card.open; if (card.open && !card.dataset.built) { card.dataset.built = '1'; card.appendChild(bizBody(b)); } });
    if (card.open) { card.dataset.built = '1'; card.appendChild(bizBody(b)); }
    return card;
  }
  function renderBiz() {
    renderBizChips();
    var f = BIZ_FILTERS.filter(function (x) { return x.id === state.bizFilter; })[0], src = $('bSource').value, area = $('bArea').value, q = $('bSearch').value.trim().toLowerCase();
    var rows = bizRows(f).filter(function (b) {
      if (src && b.source !== src) return false;
      if (area && BIZ_HOME.indexOf(b.city) === -1) return false;
      if (q && [b.name, b.city, b.kind, b.note].join(' ').toLowerCase().indexOf(q) === -1) return false;
      return true;
    });
    var box = $('bizList'); box.textContent = '';
    $('bizCount').textContent = rows.length + (rows.length === 1 ? ' business' : ' businesses') + (f.id === 'start' ? ', the ten highest scores you have not contacted yet' : '');
    rows.forEach(function (b) { box.appendChild(bizCard(b)); });
    if (!rows.length) box.appendChild(el('p', { class: 'muted', text: 'Nothing here.' }));
  }
  $('bSource').addEventListener('change', renderBiz);
  $('bArea').addEventListener('change', renderBiz);
  $('bSearch').addEventListener('input', renderBiz);

  // ---------- tabs ----------
  Array.prototype.forEach.call(document.querySelectorAll('.tabs button'), function (b) {
    b.addEventListener('click', function () {
      Array.prototype.forEach.call(document.querySelectorAll('.tabs button'), function (x) { x.setAttribute('aria-selected', String(x === b)); });
      ['leads', 'upcoming', 'other', 'byjob', 'guide', 'biz'].forEach(function (t) { $('tab-' + t).hidden = t !== b.dataset.tab; });
    });
  });

  // ---------- start ----------
  var started = false;
  function start(session) {
    if (!session) { show('login'); return; }
    if (started) return; started = true;
    $('whoEmail').textContent = session.user.email || '';
    if (window.location.hash || window.location.search) history.replaceState(null, '', window.location.pathname);
    load();
  }
  // Changes made elsewhere (the Claude connector, another device) show up without a manual reload.
  // Skipped while a card is open so nothing she is typing gets replaced.
  function refresh() {
    if (!started || document.visibilityState !== 'visible' || $('app').hidden) return;
    if (document.querySelector('#list details[open], #otherList details[open], #otherList [data-fresh], #upcomingList details[open], #upcomingList [data-fresh], #bizList details[open]')) return;
    load();
  }
  document.addEventListener('visibilitychange', refresh);
  setInterval(refresh, 30000);

  sb.auth.onAuthStateChange(function (event, session) { if (event === 'SIGNED_OUT') { started = false; show('login'); } else if (session) start(session); });
  sb.auth.getSession().then(function (r) { start(r.data.session); });
})();
