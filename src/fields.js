/*
 * FillOnce - field classification and DOM helpers.
 *
 * Pure functions (classifyParts, parseDob, ...) work in Node for tests.
 * DOM helpers (classify, collect, setValue, ...) are used by the content script.
 */
(function (root) {
  'use strict';

  const AFF = {};

  // ------------------------------------------------------------------ keys
  AFF.CANON = [
    ['firstName', 'First name'],
    ['middleName', 'Middle name'],
    ['lastName', 'Last name'],
    ['fullName', 'Full name'],
    ['email', 'Email'],
    ['phone', 'Phone / mobile'],
    ['dob', 'Date of birth'],
    ['gender', 'Gender'],
    ['address1', 'Address line 1'],
    ['address2', 'Address line 2'],
    ['city', 'City / town'],
    ['state', 'State / province'],
    ['postal', 'PIN / ZIP code'],
    ['country', 'Country'],
    ['company', 'Company / organisation'],
    ['jobTitle', 'Job title'],
    ['website', 'Website'],
    ['linkedin', 'LinkedIn'],
    ['github', 'GitHub'],
    ['college', 'College / institute'],
    ['course', 'Course / degree'],
    ['department', 'Department / branch'],
    ['rollNumber', 'Roll / registration no.'],
    ['graduationYear', 'Passing / graduation year'],
    ['username', 'Username (remembered per site)']
  ];
  const CANON_LABEL = Object.assign(Object.fromEntries(AFF.CANON), {
    dobDay: 'Birth day', dobMonth: 'Birth month', dobYear: 'Birth year'
  });
  AFF.ACADEMIC_KEYS = new Set(['college', 'course', 'department', 'rollNumber', 'graduationYear']);
  AFF.SITE_ONLY = ['username'];

  // ------------------------------------------------------------- text utils
  const CL = '\\p{L}\\p{N}\\p{M}';
  const rx = (p) => new RegExp('(?<![' + CL + '])(?:' + p + ')(?![' + CL + '])', 'u');

  function words(s) {
    return String(s == null ? '' : s)
      .replace(/([a-z\d])([A-Z])/g, '$1 $2')
      .replace(/[’'`]/g, '')
      .replace(/[^\p{L}\p{N}\p{M}\s]+/gu, ' ')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
  }
  AFF.words = words;

  function cleanLabel(s) {
    let t = String(s == null ? '' : s)
      .replace(/\([^)]*\)/g, ' ')
      .replace(/[*✱★]/g, ' ')
      .replace(/\b(required|optional|mandatory)\b/gi, ' ')
      .replace(/[:：]+\s*$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (t.length > 60) t = '';
    return t;
  }
  AFF.cleanLabel = cleanLabel;

  // ---------------------------------------------------------------- matching
  const EX_COMMON = rx('fathers?|mothers?|parents?|guardians?|spouses?|husbands?|wifes?|wives|nominee|emergency|references?|referee|referrer|friends?|child|children|kids?|siblings?|brothers?|sisters?|relatives?|beneficiar\\w*|payee|remittee|alternat\\w*|alt|secondary|other|second|2nd');
  const EX_NUM = rx('2|3|3rd|third');
  const EX_EMAIL = rx('office|work|company|business|backup|recovery|cc|bcc|official');
  const EX_PHONE = rx('office|work|company|business|landline|fax|std|isd|country ?code|area ?code|ext|extension|official');
  const EX_ADDR = rx('birth|origin|issue|issued|native|company|office|work|college|school|permanent|previous|institute|university|business|registered|ip|web|mac|url|site|domain|line ?3|address ?(?:line)? ?3');
  const EX_COUNTRY = rx('code|dial|calling|phone|isd|iso|prefix');
  const EX_COMPANY = rx('fathers?|mothers?|parents?|guardians?|spouses?|husbands?|wifes?|wives|references?|friends?|previous|size|type|industry|sector|website|url|domain|code|id|reg(?:istration)?|logo|desc(?:ription)?|board|tier|branch|dept|department|stream|roll|course|degree');
  const EX_DEPT = rx('bank|ifsc|find|git|switch|repo|checkout|office|company');
  const EX_WEBSITE = rx('company|employer|office|work|business|fathers?|mothers?|parents?|guardians?|spouses?');
  const BANK_RECIPIENT = rx('recipient|receiver|beneficiar\\w*|payee|remittee');

  const ADDR1 = rx('address ?(?:line)? ?(?:1|one)?\\d?|addr(?:ess)?|street(?: ?address)?|ঠিকানা|पता');
  const ADDR1_PRE = new Set(['enter', 'your', 'please', 'the', 'a', 'my', 'full', 'complete', 'mailing', 'home', 'residential',
    'postal', 'delivery', 'billing', 'shipping', 'street', 'current', 'house', 'present', 'correspondence', 'communication']);
  const NAME_PRE = new Set(['enter', 'please', 'your', 'full', 'complete', 'legal', 'applicant', 'candidate', 'customer', 'billing',
    'shipping', 'contact', 'recipient', 'receiver', 'my', 'the', 'a', 'person', 'candidates',
    'student', 'students', 'learner', 'learners', 'pupil', 'employee', 'staff', 'member', 'user', 'participant', 'attendee',
    'registrant', 'trainee', 'intern', 'passenger', 'traveller', 'traveler', 'guest', 'author', 'speaker', 'client', 'subscriber', 'visitor', 'individual', 'self', 'own']);
  const NAME_OF_ROLE = new Set(['applicant', 'candidate', 'person', 'customer', 'student', 'learner', 'employee', 'member', 'participant', 'attendee', 'registrant', 'user', 'subscriber', 'client', 'author']);

  // [key, regex, exclusions] or ['@special']
  const RULES = [
    ['email', rx('e ?mail\\d?|mail ?id|ইমেইল|ইমেল|ईमेल'), [EX_COMMON, EX_EMAIL, EX_NUM]],
    ['username', rx('user ?name|user ?id|login ?(?:id|name)?|handle|screen ?name|nick ?name'), []],
    ['firstName', rx('first ?names?|given ?names?|fore ?name|f ?name|fname'), [EX_COMMON]],
    ['lastName', rx('last ?names?|sur ?name|surname|family ?name|l ?name|lname'), [EX_COMMON]],
    ['middleName', rx('middle ?(?:name|initial)'), [EX_COMMON]],
    ['dob', rx('date ?of ?birth|d ?o ?b|birth ?date|birth ?day|birthday|born ?on|জন্ম ?তারিখ'), [EX_COMMON]],
    ['dobDay', rx('(?:birth|bday|dob) ?day'), [EX_COMMON]],
    ['dobMonth', rx('(?:birth|bday|dob) ?month'), [EX_COMMON]],
    ['dobYear', rx('(?:birth|bday|dob) ?year'), [EX_COMMON]],
    ['phone', rx('phone ?(?:no|number|num)?\\d?|mobile ?(?:no|number|num|phone)?\\d?|cell ?(?:phone|no|number)?|telephone|tel\\d?|contact ?(?:no|number|num|phone)|whats ?app ?(?:no|number|num)?|phn|ফোন|মোবাইল|मोबाइल|फोन'), [EX_COMMON, EX_PHONE, EX_NUM]],
    ['postal', rx('pin ?code|pincode|zip ?(?:code)?|post(?:al)? ?code|postcode|পিন ?কোড|পিন|पिन ?कोड|पिन'), [EX_COMMON, EX_ADDR]],
    ['address2', rx('address ?(?:line)? ?(?:2|two)|addr(?:ess)? ?(?:line)? ?2|apartment|apt|suite|street ?2|line ?2'), [EX_COMMON, EX_ADDR]],
    ['linkedin', rx('linked ?in(?: ?(?:url|profile|link|id))?'), []],
    ['github', rx('git ?hub(?: ?(?:url|profile|link|username|id))?'), []],
    ['website', rx('web ?site(?: ?(?:url|link|address))?|homepage|home ?page|portfolio(?: ?(?:url|link|site))?|personal ?(?:site|url|link)'), [EX_WEBSITE]],
    ['@addr1'],
    ['city', rx('city|town|city ?town|town ?city|village|শহর|शहर'), [EX_COMMON, EX_ADDR]],
    ['state', rx('state|province|region|rajya|রাজ্য|राज्य'), [EX_COMMON, EX_ADDR]],
    ['country', rx('country|nation|দেশ|देश'), [EX_COMMON, EX_ADDR, EX_COUNTRY]],
    ['rollNumber', rx('roll ?(?:no|number|num)|registration ?(?:no|number|num)|enrol+ment ?(?:no|number|num)|student ?id|admission ?(?:no|number|num)'), [EX_COMMON]],
    ['graduationYear', rx('passing ?year|year ?of ?passing|graduation ?year|grad ?year|batch ?year|pass ?out ?year|expected ?graduation'), [EX_COMMON]],
    ['course', rx('course(?: ?name)?|degree(?: ?name)?|programme|program(?: ?name)?|qualification|level ?or ?course ?or ?programme'), [EX_COMMON]],
    ['department', rx('department|dept|stream|speciali[sz]ation|major|academic ?branch|(?:course|study|engineering|institute|college) ?branch'), [EX_COMMON, EX_DEPT]],
    ['college', rx('institut(?:e|ion)(?: ?name)?|college(?: ?name)?|university(?: ?name)?|school(?: ?name)?|academy(?: ?name)?|campus(?: ?name)?'), [EX_COMPANY]],
    ['company', rx('company(?: ?name)?|organi[sz]ation(?: ?name)?|employer(?: ?name)?|business ?name|firm(?: ?name)?|org(?: ?name)?|workplace'), [EX_COMPANY]],
    ['jobTitle', rx('job ?title|designation|occupation|profession|current ?(?:role|position)|position ?title|job ?role|your ?role'), [EX_COMMON]],
    ['gender', rx('gender|sex|লিঙ্গ|লিঞ্গ|लिंग'), [EX_COMMON]],
    ['@fullName']
  ];

  function matchAddr1(t) {
    const m = ADDR1.exec(t);
    if (!m) return '';
    const pre = t.slice(0, m.index).trim();
    if (pre) {
      for (const w of pre.split(' ')) if (!ADDR1_PRE.has(w)) return '!';
    }
    if (EX_COMMON.test(t) || EX_ADDR.test(t)) return '!';
    return 'address1';
  }

  function matchFullName(t) {
    const tk = t.split(' ');
    const i = tk.findIndex((w) => w === 'name' || w === 'নাম' || w === 'नाम' || w === 'fullname');
    if (i < 0) return '';
    if (tk[i] === 'fullname') return 'fullName';
    for (let j = 0; j < i; j++) if (!NAME_PRE.has(tk[j])) return '!';
    const next = tk[i + 1];
    if (next === 'on') return '!';
    if (next === 'of' && !NAME_OF_ROLE.has(tk[i + 2])) return '!';
    return 'fullName';
  }

  /** returns a canonical key, '' (no idea) or '!' (looks like a *qualified* variant: treat as custom). */
  function matchCanonical(text) {
    const t = words(text);
    if (!t) return '';
    if (t === 'first') return 'firstName';
    if (t === 'last') return 'lastName';
    for (const r of RULES) {
      if (r[0] === '@addr1') {
        const a = matchAddr1(t);
        if (a) return a;
        continue;
      }
      if (r[0] === '@fullName') {
        const f = matchFullName(t);
        if (f) return f;
        continue;
      }
      if (r[1].test(t)) {
        return r[2].some((e) => e.test(t)) ? '!' : r[0];
      }
    }
    return '';
  }
  AFF.matchCanonical = matchCanonical;

  // --------------------------------------------------------------- sensitive
  const HARD = rx('pass ?words?|pass ?code|passwd|pwd|otp|one ?time|cvv|cvc|cvn|card ?(?:no|number|num)|credit ?card|debit ?card|captcha|atm ?pin|card ?pin|upi ?pin|mpin|security ?pin|name ?on ?card|card ?holder|card ?name');
  const SOFT = rx('aadhaar|aadhar|pan|ssn|social ?security|passport|account ?(?:no|number|num)|ifsc|upi|driving ?licen[sc]e|voter ?id|gstin?|tax ?id|secret|token|security ?(?:answer|question)|routing|iban|swift');
  const CHECKBOX_SKIP = rx('terms|conditions|privacy|policy|gdpr|consent|agree|accept|declar\\w*|certif\\w*|acknowledg\\w*|confirm|attest|remember ?me|keep ?me ?signed|stay ?signed|subscribe|newsletter|marketing|promotional|updates|notifications|robot|human|captcha|save ?card|auto ?renew|recurring');
  const QUALIFIERS = rx('fathers?|mothers?|parents?|guardians?|spouses?|husbands?|wifes?|wives|nominee|emergency|references?|referee|friends?|alternat\\w*|secondary|permanent|office|work|company|business|previous|landline|fax|other|cc|bcc|recovery|backup');
  const GENERIC = /^(please )?(enter|type|write|select|choose|pick|click)( your| the| a| an)?( answer| text| value| input| field| here| one| option| response| below)?$|^(your )?(answer|response|text|input|field|value|search|required|optional|none|na|n a)$/;
  const CUSTOM_STOP = new Set(['enter', 'your', 'you', 'please', 'the', 'a', 'an', 'here', 'type', 'provide', 'required', 'optional', 'field', 'what', 'is', 'are', 'my', 'currently',
    'select', 'choose', 'pick', 'specify', 'mention', 'fill', 'valid', 'above', 'below']);
  const CUSTOM_SKIP = rx('search|query|find|filter|jump|lookup|look ?up|browse|explore|branch|branches|commit|commits|repo|repository|repositories|file|files|folder|folders|prompt|chat|reply|replies|keyword|keywords|comments?|message|subject|description|coupon|promo|voucher|gift|quantity|qty|amount|price|total|captcha|answer|feedback|review|notes?|remarks?|title|text|code|verification|verify|otp|token|referral|invite|serial|order ?(?:no|number|id)|tracking|ticket|booking|reference ?(?:no|number|id)|transaction|invoice|bill|date|time|hear ?about|recommend|bring ?you|describe');
  const CONV_Q_RE = /^(?:are you a|do you|did you|have you|would you|how|why|which|who|whom|whose|tell|describe|explain|rate|rank)\b/;

  const NORM_MAP = {
    fathers: 'father', mothers: 'mother', parents: 'parent', guardians: 'guardian',
    spouses: 'spouse', husbands: 'husband', wives: 'wife', wifes: 'wife',
    friends: 'friend', siblings: 'sibling', brothers: 'brother', sisters: 'sister',
    children: 'child', kids: 'child', candidates: 'candidate', nominees: 'nominee',
    mobile: 'phone', cell: 'phone', telephone: 'phone', tel: 'phone', phn: 'phone', whatsapp: 'phone',
    mail: 'email', addr: 'address', street: 'address',
    pin: 'postal', pincode: 'postal', zip: 'postal', zipcode: 'postal', postcode: 'postal',
    birthdate: 'dob', birthday: 'dob',
    office: 'work', company: 'work', business: 'work', official: 'work', workplace: 'work',
    alternate: 'alt', alternative: 'alt', secondary: 'alt', '2nd': 'alt', second: 'alt',
    aadhar: 'aadhaar', organisation: 'org', organization: 'org', employer: 'org', firm: 'org'
  };
  const NORM_DROP = new Set(['of', 'for', 'in', 'on', 'to', 'the', 'a', 'an', 'full', 'card', 'no', 'num', 'number']);

  /** Canonical signature for custom keys/labels so minor phrasing differences share one match without collapsing distinct meanings. */
  function customNorm(textOrKey) {
    const raw = String(textOrKey || '').replace(/^x:/, '').replace(/-/g, ' ');
    const toks = words(raw).replace(/\be mail\b/g, 'email').split(' ').filter(Boolean);
    const out = new Set();
    for (const tk of toks) {
      if (CUSTOM_STOP.has(tk) || NORM_DROP.has(tk)) continue;
      const mapped = NORM_MAP[tk] || tk;
      if (mapped) out.add(mapped);
    }
    if (out.has('email')) { out.delete('address'); out.delete('id'); }
    return out.size ? Array.from(out).sort().join('+') : '';
  }
  AFF.customNorm = customNorm;

  function meaningful(h) {
    if (!h) return false;
    const w = words(h);
    return w.length >= 2 && !GENERIC.test(w);
  }

  function customFrom(text, sensitive, confidence, reason) {
    const label = cleanLabel(text) || String(text).trim().slice(0, 60);
    const slug = words(label).split(' ').filter((w) => w && !CUSTOM_STOP.has(w)).join('-').slice(0, 48);
    if (!slug) return null;
    return { key: 'x:' + slug, label: label, custom: true, sensitive: !!sensitive, confidence: confidence || 'high', reason: reason || '' };
  }

  function fromAutocomplete(ac) {
    const toks = String(ac || '').toLowerCase().split(/\s+/).filter(Boolean)
      .filter((t) => !t.startsWith('section-') && !['shipping', 'billing', 'home', 'work', 'mobile', 'fax', 'pager'].includes(t));
    const last = toks[toks.length - 1];
    const MAP = {
      'given-name': 'firstName', 'family-name': 'lastName', 'additional-name': 'middleName', name: 'fullName',
      email: 'email', tel: 'phone', 'tel-national': 'phone', 'street-address': 'address1', 'address-line1': 'address1',
      'address-line2': 'address2', 'address-level2': 'city', 'address-level1': 'state', 'postal-code': 'postal',
      country: 'country', 'country-name': 'country', organization: 'company', 'organization-title': 'jobTitle',
      bday: 'dob', 'bday-day': 'dobDay', 'bday-month': 'dobMonth', 'bday-year': 'dobYear', username: 'username', sex: 'gender'
    };
    return MAP[last] || '';
  }

  function mk(key, confidence, reason) {
    return { key: key, label: CANON_LABEL[key] || key, custom: false, sensitive: false, confidence: confidence || 'high', reason: reason || '' };
  }

  /** Pure classifier. parts: {type, autocomplete, label, nearby, aria, placeholder, title, name, id, splitDobPart}. Returns null = leave this field alone. */
  function classifyParts(p, ctx) {
    const type = String(p.type || 'text').toLowerCase();
    const ac = String(p.autocomplete || '').toLowerCase().trim();
    if (type === 'password') return null;
    if (/(^|\s)(cc-[a-z-]+|one-time-code|new-password|current-password)(\s|$)/.test(ac)) return null;

    const all = words([p.label, p.nearby, p.aria, p.placeholder, p.title, p.name, p.id].filter(Boolean).join(' '));
    if (HARD.test(all)) return null;
    if (ctx && ctx.category === 'banking' && BANK_RECIPIENT.test(all)) return null;
    if (type === 'checkbox' && CHECKBOX_SKIP.test(all)) return null;
    const soft = SOFT.test(all);

    const sources = [
      ['label', p.label],
      ['nearby', p.nearby],
      ['aria', p.aria],
      ['placeholder', p.placeholder],
      ['title', p.title]
    ];
    const human = [];
    for (const [src, raw] of sources) {
      if (!raw) continue;
      if (/@/.test(raw) && src === 'placeholder') { human.push({ src: src, text: '\u0000email' }); continue; }
      if (/^(https?:\/\/|www\.)/i.test(String(raw).trim()) && src === 'placeholder') { human.push({ src: src, text: '\u0000url' }); continue; }
      const cl = cleanLabel(raw);
      if (cl) human.push({ src: src, text: cl });
    }

    if (soft) {
      const hSrc = human.find((h) => h.text !== '\u0000email' && h.text !== '\u0000url' && meaningful(h.text));
      const src = hSrc ? hSrc.text : (p.name || p.id || '');
      if (!src) return null;
      const conf = !hSrc ? 'unsure' : (hSrc.src === 'nearby' ? 'unsure' : 'high');
      const rsn = !hSrc ? 'guessed from field attribute' : (hSrc.src === 'nearby' ? 'from nearby text' : '');
      return customFrom(src, true, conf, rsn);
    }

    // Standalone boolean checkboxes always store as custom Yes/No preferences (never overwrite email/phone/name/etc.).
    if (type === 'checkbox') {
      const hSrc = human.find((h) => h.text !== '\u0000email' && h.text !== '\u0000url' && meaningful(h.text));
      const src = hSrc ? hSrc.text : (p.name || p.id || '');
      if (!src || CUSTOM_SKIP.test(words(src))) return null;
      const conf = !hSrc ? 'unsure' : (hSrc.src === 'nearby' ? 'unsure' : 'high');
      const rsn = !hSrc ? 'guessed from field attribute' : (hSrc.src === 'nearby' ? 'from nearby text' : '');
      return customFrom(src, false, conf, rsn);
    }

    const acKey = fromAutocomplete(ac);
    if (acKey) return mk(acKey, 'high');
    if (p.splitDobPart) return mk(p.splitDobPart, 'unsure', 'split date of birth');

    let firstHuman = null;
    for (const h of human) {
      if (h.text === '\u0000email') return mk('email', 'high');
      if (h.text === '\u0000url') {
        if (!firstHuman && type === 'url') return mk('website', 'high');
        continue;
      }
      if (!meaningful(h.text)) continue;
      const m = matchCanonical(h.text);
      if (m && m !== '!') {
        const weakNearby = h.src === 'nearby' && !human.some((o) => o !== h && o.text !== '\u0000email' && o.text !== '\u0000url' && matchCanonical(o.text) === m);
        return mk(m, weakNearby ? 'unsure' : 'high', weakNearby ? 'from nearby text' : '');
      }
      if (m === '!' || QUALIFIERS.test(words(h.text))) {
        const conf = h.src === 'nearby' || h.src === 'placeholder' || h.src === 'title' ? 'unsure' : 'high';
        const rsn = h.src === 'nearby' ? 'from nearby text' : (conf === 'unsure' ? 'from placeholder' : '');
        return customFrom(h.text, false, conf, rsn);
      }
      if (!firstHuman) firstHuman = h;
    }
    for (const a of [p.name, p.id]) {
      if (!a) continue;
      const m = matchCanonical(a);
      if (m && m !== '!') return mk(m, 'unsure', 'guessed from field attribute');
      if (m === '!') break;
    }
    if (type === 'email') return mk('email', firstHuman ? 'unsure' : 'high', firstHuman ? 'guessed from input type' : '');
    if (type === 'tel') return mk('phone', firstHuman ? 'unsure' : 'high', firstHuman ? 'guessed from input type' : '');
    if (type === 'url' && !firstHuman) return mk('website', 'high');
    if (firstHuman) {
      const conf = firstHuman.src === 'nearby' || firstHuman.src === 'placeholder' || firstHuman.src === 'title' ? 'unsure' : 'high';
      const rsn = firstHuman.src === 'nearby' ? 'from nearby text' : (conf === 'unsure' ? 'from placeholder' : '');
      return customFrom(firstHuman.text, false, conf, rsn);
    }
    return null;
  }
  AFF.classifyParts = classifyParts;
  AFF.classifyText = function (label) { return classifyParts({ type: 'text', label: label }); };

  const BANK_HOST_RE = /(?:^|\.)(?:onlinesbi|sbi|hdfc|hdfcbank|icici|icicibank|axisbank|kotak|yesbank|pnb|bankofbaroda|canarabank|unionbank|paypal|stripe|razorpay|paytm|phonepe|cashfree|billdesk|incometax|gst\.gov|epfindia|nsdl|cdsl|zerodha|groww|upstox|chase|bankofamerica|wellsfargo|citibank|hsbc|barclays|revolut|wise)\b|netbanking|banking|checkout/i;
  const HIGH_BANK_RE = rx('cvv|cvc|credit ?card|debit ?card|card ?(?:no|number)|mpin|transaction ?pass\\w*|beneficiar\\w*|payee|remitter|transfer ?amount|net ?banking');
  const SOFT_BANK_RE = rx('ifsc|iban|swift|routing ?(?:no|number)?|account ?(?:no|number|num)|upi|cif');
  const COLLEGE_HOST_RE = /(?:\.edu(?:\.[a-z]{2})?|\.ac\.[a-z]{2}|college|university|campus|admission|exam|scholar|nta\.nic|aicte|ugc|nptel|coursera|edx|school|academy)\b/i;
  const COLLEGE_FIELD_RE = rx('roll ?(?:no|number|num)|enrol+ment|cgpa|sgpa|semester|passing ?year|graduation ?year|course|degree|programme|stream|institut(?:e|ion)|college|university|school');
  const JOB_HOST_RE = /(?:linkedin|indeed|naukri|internshala|wellfound|angel\.co|greenhouse|lever\.co|myworkdayjobs|workday|ashbyhq|smartrecruiters|icims|taleo|careers|jobs)\b/i;
  const JOB_FIELD_RE = rx('resume|cv|cover ?letter|portfolio|linkedin|github|salary|ctc|notice ?period|work ?auth\\w*|sponsor\\w*|relocate|experience|designation|employer');
  const IDENTITY_KEYS = new Set(['email', 'phone', 'firstName', 'lastName', 'fullName', 'dob', 'dobDay', 'dobMonth', 'dobYear', 'address1', 'city', 'state', 'postal', 'country', 'college', 'company', 'rollNumber', 'username']);

  /** Classify the page/form intent from host, title, and extracted field parts. */
  AFF.detectContextFromParts = function (host, title, partsList) {
    const h = String(host || '').toLowerCase();
    const ht = (h + ' ' + String(title || '')).toLowerCase();
    let highBank = 0, softBank = 0, collegeHits = 0, jobHits = 0, idHits = 0;
    for (const p of partsList || []) {
      const all = words([p.label, p.nearby, p.aria, p.placeholder, p.title, p.name, p.id].filter(Boolean).join(' '));
      const ac = String(p.autocomplete || '').toLowerCase();
      if (HIGH_BANK_RE.test(all) || /\bcc-[a-z-]+/.test(ac)) highBank++;
      if (SOFT_BANK_RE.test(all)) softBank++;
      if (COLLEGE_FIELD_RE.test(all)) collegeHits++;
      if (JOB_FIELD_RE.test(all)) jobHits++;
      const info = classifyParts(p);
      if (info && IDENTITY_KEYS.has(info.key)) idHits++;
    }
    const isCollege = COLLEGE_HOST_RE.test(h) || collegeHits >= 2;
    if (BANK_HOST_RE.test(ht) || highBank >= 1 || (softBank >= 2 && !isCollege)) {
      return { category: 'banking', label: 'Banking / payment (strict)', strict: true, skipAutoLearn: true };
    }
    if (isCollege) {
      return { category: 'college', label: 'College / education', strict: false, skipAutoLearn: false };
    }
    if (JOB_HOST_RE.test(h) || jobHits >= 2) {
      return { category: 'job', label: 'Job application', strict: false, skipAutoLearn: false };
    }
    if (idHits === 0 && (partsList || []).length <= 2) {
      return { category: 'app', label: 'Web app / non-profile', strict: false, skipAutoLearn: true };
    }
    return { category: 'general', label: 'Standard form', strict: false, skipAutoLearn: false };
  };

  AFF.isQualifiedLabel = function (label) {
    const w = words(label);
    return QUALIFIERS.test(w) || EX_COMMON.test(w) || EX_ADDR.test(w);
  };

  AFF.skipCustom = function (info) {
    const w = words(info.label);
    if (CUSTOM_SKIP.test(w)) return true;
    const slugWords = String(info.key || '').replace(/^x:/, '').replace(/-/g, ' ').trim();
    if (!slugWords || CUSTOM_SKIP.test(slugWords)) return true;
    const contentParts = slugWords.split(' ').filter((x) => x && x !== 'or' && x !== 'and');
    if (contentParts.length >= 5) return true;
    const isQuestion = /\?$/.test(String(info.label || '').trim()) || CONV_Q_RE.test(w);
    if (isQuestion && /\bor\b/.test(slugWords)) return true;
    if (/\?$/.test(String(info.label || '').trim()) && contentParts.length >= 2 && CONV_Q_RE.test(w)) return true;
    if (/^(?:how|why|which|who|whom|whose|tell|describe|explain|rate|rank)\b/.test(w) && contentParts.length >= 2) return true;
    return false;
  };

  // -------------------------------------------------------- value handling
  const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
  const PLACEHOLDER_OPT = /^(select|choose|please|--|—|none|n\/a|pick)/i;
  const YES_WORDS = new Set(['yes', 'y', 'true', '1', 'on', 'checked']);
  const NO_WORDS = new Set(['no', 'n', 'false', '0', 'off', 'unchecked']);
  const MONTHS = [
    ['january', 'jan'], ['february', 'feb'], ['march', 'mar'], ['april', 'apr'], ['may'], ['june', 'jun'],
    ['july', 'jul'], ['august', 'aug'], ['september', 'sep', 'sept'], ['october', 'oct'], ['november', 'nov'], ['december', 'dec']
  ];

  function monthNumber(v) {
    const w = words(v);
    if (!w) return '';
    const n = parseInt(w, 10);
    if (n >= 1 && n <= 12 && /^\d{1,2}$/.test(w)) return String(n);
    const idx = MONTHS.findIndex((names) => names.includes(w));
    return idx >= 0 ? String(idx + 1) : '';
  }
  AFF.monthNumber = monthNumber;

  function normalizeBool(v) {
    const w = words(v);
    if (YES_WORDS.has(w)) return 'yes';
    if (NO_WORDS.has(w)) return 'no';
    return '';
  }
  AFF.normalizeBool = normalizeBool;

  function splitMulti(v) {
    return String(v == null ? '' : v).split(/\s*[,;|]\s*/).map((s) => s.trim()).filter(Boolean);
  }
  AFF.splitMulti = splitMulti;

  /**
   * Match one stored string against an array of option descriptors.
   * opts items: { text, value, el? } (used by selects, radios, pills, checkgroups, custom dropdowns).
   * Returns { idx, fuzzy, reason } or null. Fuzzy matches are surfaced to the UI as "unsure".
   */
  function matchOptionItem(opts, wantRaw, key, allowPartial) {
    const want = words(wantRaw);
    if (!want || !opts.length) return null;
    const isGenericVal = (val) => !val || /^(on|true|false|\d+)$/.test(words(val));
    // Token-normalized comparison tolerates punctuation/spacing differences (e.g. "St. John's" vs "St Johns").
    const tok = (s) => words(s).replace(/[^a-z0-9]+/g, ' ').trim();
    const wantTok = tok(wantRaw);
    let hit = opts.findIndex((o) => {
      const t = words(o.text);
      const v = !isGenericVal(o.value) ? words(o.value) : '';
      return t === want || (v && v === want) || (wantTok && (tok(o.text) === wantTok || (v && tok(o.value) === wantTok)));
    });
    if (hit >= 0) return { idx: hit, fuzzy: false, reason: '' };

    // Day-of-month can be represented as "1" or "01".
    if (key === 'dobDay') {
      const wn = parseInt(want, 10);
      if (wn >= 1 && wn <= 31) {
        hit = opts.findIndex((o) => parseInt(words(o.text), 10) === wn || parseInt(words(o.value), 10) === wn);
        if (hit >= 0) return { idx: hit, fuzzy: false, reason: '' };
      }
    }
    // Month can be numeric, full name, or abbreviation.
    if (key === 'dobMonth') {
      const mn = parseInt(want, 10);
      if (mn >= 1 && mn <= 12) {
        const names = MONTHS[mn - 1];
        hit = opts.findIndex((o) => {
          const t = words(o.text), v = words(o.value);
          return parseInt(t, 10) === mn || parseInt(v, 10) === mn || names.includes(t) || names.includes(v) || names.includes(tok(o.text));
        });
        if (hit >= 0) return { idx: hit, fuzzy: false, reason: '' };
      }
    }

    // Boolean-like choices (Yes/No, True/False, 1/0) across radios/selects/pills.
    const bWant = normalizeBool(wantRaw);
    if (bWant) {
      hit = opts.findIndex((o) => normalizeBool(o.text) === bWant || (!isGenericVal(o.value) && normalizeBool(o.value) === bWant));
      if (hit >= 0) {
        const wOpt = words(opts[hit].text);
        const exact = (wOpt === 'yes' || wOpt === 'no') && (want === 'yes' || want === 'no');
        return { idx: hit, fuzzy: !exact, reason: exact ? '' : 'boolean match' };
      }
    }

    // Gender labels vary a lot across forms; keep this strict to known tokens.
    if (key === 'gender') {
      const g = want[0];
      hit = opts.findIndex((o) => {
        const t = words(o.text);
        return t === want || (g === 'm' && /^male$|^m$|^man$/.test(t)) || (g === 'f' && /^female$|^f$|^woman$/.test(t))
          || (g === 'o' && /^other$|^non binary$|^prefer not to say$/.test(t));
      });
      if (hit >= 0) return { idx: hit, fuzzy: false, reason: '' };
    }

    // Partial/contains match is only allowed for location-like keys or when the caller explicitly opts in.
    // It is always marked fuzzy so the user can verify/undo.
    if (allowPartial || key === 'state' || key === 'country' || key === 'city') {
      hit = opts.findIndex((o) => {
        const t = tok(o.text);
        return t.length >= 3 && wantTok.length >= 3 && (t.includes(wantTok) || wantTok.includes(t));
      });
      if (hit >= 0) return { idx: hit, fuzzy: true, reason: 'partial option match' };
    }
    return null;
  }
  AFF.matchOptionItem = matchOptionItem;

  function parseDob(text, mdy) {
    const t = String(text || '').trim();
    let y, m, d;
    let mt = t.match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})$/);
    if (mt) { y = +mt[1]; m = +mt[2]; d = +mt[3]; }
    else {
      mt = t.match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{4})$/);
      if (!mt) return '';
      let a = +mt[1], b = +mt[2];
      y = +mt[3];
      if (mdy || (b > 12 && a <= 12)) { m = a; d = b; } else { d = a; m = b; }
    }
    if (y < 1900 || y > new Date().getFullYear() || m < 1 || m > 12 || d < 1 || d > 31) return '';
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCMonth() !== m - 1) return '';
    return y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
  }
  AFF.parseDob = parseDob;

  function dobOrderFromHint(hint) {
    const h = String(hint || '').toLowerCase();
    const fm = h.match(/\b(?:y{2,4}|m{1,2}|d{1,2})\s*([-./])\s*(?:y{2,4}|m{1,2}|d{1,2})\s*\1\s*(?:y{2,4}|m{1,2}|d{1,2})\b/);
    const sep = fm ? fm[1] : null;
    if (/y{2,4}\W*m{1,2}\W*d{1,2}/.test(h)) return { order: 'ymd', sep: sep || '-' };
    if (/m{1,2}\W*d{1,2}\W*y{2,4}/.test(h)) return { order: 'mdy', sep: sep || '/' };
    if (/d{1,2}\W*m{1,2}\W*y{2,4}/.test(h)) return { order: 'dmy', sep: sep || '/' };
    return { order: '', sep: sep || '/' };
  }

  function formatDob(iso, hint, type) {
    if (type === 'date') return iso;
    const [y, m, d] = iso.split('-');
    if (!y || !m || !d) return iso;
    const f = dobOrderFromHint(hint);
    if (f.order === 'ymd') return [y, m, d].join(f.sep);
    if (f.order === 'mdy') return [m, d, y].join(f.sep);
    return [d, m, y].join(f.sep);
  }
  AFF.formatDob = formatDob;
  AFF.dobOrderFromHint = dobOrderFromHint;

  function formatPhone(v, maxLength) {
    if (maxLength > 0 && maxLength <= 10) {
      const d = String(v).replace(/\D/g, '');
      return d.length > 10 ? d.slice(-10) : d;
    }
    return v;
  }
  AFF.formatPhone = formatPhone;

  /** validate + normalise a value we are about to store. Returns '' to reject. */
  AFF.normalizeForStore = function (info, raw, opts) {
    opts = opts || {};
    let v = String(raw == null ? '' : raw).trim();
    if (!v) return '';
    const key = info.key;
    if (key === 'dob') return parseDob(v, opts.mdy);
    if (key === 'email') return EMAIL_RE.test(v) ? v : '';
    if (key === 'phone') { const n = v.replace(/\D/g, '').length; return n >= 7 && n <= 15 ? v : ''; }
    if (key === 'postal') return /^[A-Za-z0-9][A-Za-z0-9 \-]{2,9}$/.test(v) ? v : '';
    if (opts.isSelect && PLACEHOLDER_OPT.test(v)) return '';
    if (opts.isCheckbox) { const b = normalizeBool(v); return b ? (b === 'yes' ? 'Yes' : 'No') : ''; }
    if (v.length > (info.custom && !opts.isGroup ? 80 : 200)) return '';
    return v;
  };

  // ---------------------------------------------------------------- DOM side
  const TEXT_TYPES = new Set(['', 'text', 'email', 'tel', 'url', 'date']);

  function textWithout(node, keepLines) {
    const c = node.cloneNode(true);
    c.querySelectorAll('input,select,textarea,button,script,style,option').forEach((n) => n.remove());
    const raw = String(c.textContent || '');
    return keepLines ? raw.replace(/[^\S\n]+/g, ' ').trim() : raw.replace(/\s+/g, ' ').trim();
  }

  function nearbyText(el) {
    const p = el.parentElement;
    const cands = [el.previousElementSibling, p && p.previousElementSibling, p && p.firstElementChild !== el ? p.firstElementChild : null];
    for (const n of cands) {
      if (!n || (n.matches && n.matches('input,select,textarea'))) continue;
      const t = textWithout(n);
      if (t && t.length <= 40) return t;
    }
    return '';
  }

  function labelInfo(el) {
    const parts = [];
    try { if (el.labels) for (const l of el.labels) parts.push(textWithout(l)); } catch (e) { /* ignore */ }
    const lb = el.getAttribute('aria-labelledby');
    if (lb) {
      const rn = el.getRootNode();
      lb.split(/\s+/).forEach((id) => {
        const n = rn && rn.getElementById ? rn.getElementById(id) : null;
        if (n && n !== el && !(el.contains && el.contains(n))) parts.push(textWithout(n));
      });
    }
    const s = parts.join(' ').trim();
    if (s) return { label: s, nearby: '' };
    return { label: '', nearby: nearbyText(el) };
  }
  function labelText(el) {
    const info = labelInfo(el);
    return info.label || info.nearby;
  }

  AFF.classify = function (el) {
    const lb = labelInfo(el);
    return classifyParts({
      type: el.tagName === 'SELECT' ? 'select' : (el.getAttribute('type') || 'text'),
      autocomplete: el.getAttribute('autocomplete') || '',
      label: lb.label,
      nearby: lb.nearby,
      aria: el.getAttribute('aria-label') || '',
      placeholder: el.getAttribute('placeholder') || '',
      title: el.getAttribute('title') || '',
      name: el.getAttribute('name') || '',
      id: el.id || ''
    });
  };

  const APP_SEARCH_CHROME_SEL = 'nav,search,[role=search],[role=searchbox],[role=menu],[role=menubar],[role=toolbar],[role=tablist]';

  function isSearchOrChrome(el) {
    if (!el || !el.closest) return false;
    if (el.closest(APP_SEARCH_CHROME_SEL)) return true;
    const role = (el.getAttribute && el.getAttribute('role') || '').toLowerCase();
    if (role === 'searchbox') return true;
    const hdr = el.closest('header');
    if (hdr) {
      const inputs = hdr.querySelectorAll('input:not([type=hidden]):not([type=submit]):not([type=button]),select,textarea');
      if (inputs.length <= 1) return true;
    }
    return false;
  }

  AFF.isField = function (el) {
    if (!el || !el.tagName) return false;
    if (isSearchOrChrome(el)) return false;
    if (el.tagName === 'SELECT' || el.tagName === 'TEXTAREA') return true;
    if (el.tagName !== 'INPUT') return false;
    return TEXT_TYPES.has((el.getAttribute('type') || 'text').toLowerCase());
  };

  function styleHidden(cs) {
    if (!cs) return false;
    if (cs.visibility === 'hidden' || cs.visibility === 'collapse' || cs.display === 'none') return true;
    const op = parseFloat(cs.opacity);
    if (!Number.isNaN(op) && op < 0.1) return true;
    if (cs.clipPath && /(?:inset\(\s*(?:50|100)%|circle\(\s*0(?:px|%)?\s*\)|polygon\(\s*0)/i.test(cs.clipPath)) return true;
    if (cs.transform && /^(?:matrix\(\s*0\s*,|matrix3d\(\s*0\s*,|scale\(\s*0(?:\s*,|\s*\)))/i.test(cs.transform)) return true;
    return false;
  }

  function isOccludedInViewport(el, r) {
    if (typeof document === 'undefined' || typeof window === 'undefined') return false;
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    if (cx <= 0 || cy <= 0 || cx >= window.innerWidth || cy >= window.innerHeight) return false;
    const rn = el.getRootNode ? el.getRootNode() : document;
    const fn = (rn && rn.elementFromPoint) ? rn.elementFromPoint.bind(rn) : (document.elementFromPoint ? document.elementFromPoint.bind(document) : null);
    if (!fn) return false;
    const hit = fn(cx, cy);
    if (!hit || hit === el || el.contains(hit) || hit.contains(el)) return false;
    if (hit.hasAttribute && hit.hasAttribute('data-fillonce')) return false;
    if (el.parentElement && el.parentElement.contains(hit)) return false;
    try { if (el.labels && Array.from(el.labels).some((l) => l === hit || l.contains(hit))) return false; } catch (e) { /* ignore */ }
    if (hit.closest && hit.closest('label')) return false;
    return true;
  }

  function visible(el) {
    if (!el || !el.isConnected) return false;
    if (el.getClientRects && !el.getClientRects().length) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) return false;
    const sx = (typeof window !== 'undefined' && window.scrollX) || 0;
    const sy = (typeof window !== 'undefined' && window.scrollY) || 0;
    if (r.right + sx <= 0 || r.bottom + sy <= 0) return false;
    if (typeof document !== 'undefined' && typeof window !== 'undefined') {
      const maxW = Math.max((document.documentElement && document.documentElement.scrollWidth) || 0, window.innerWidth || 0);
      if (maxW > 0 && r.left + sx >= maxW + 40) return false;
    }
    const cs = getComputedStyle(el);
    if (styleHidden(cs)) return false;
    for (let p = el.parentElement, depth = 0; p && depth < 12 && p.tagName !== 'BODY' && p.tagName !== 'HTML'; p = p.parentElement, depth++) {
      const pcs = getComputedStyle(p);
      if (styleHidden(pcs)) return false;
      const ov = (pcs.overflow || '') + ' ' + (pcs.overflowX || '') + ' ' + (pcs.overflowY || '');
      if (/(?:hidden|clip)/.test(ov)) {
        const pr = p.getBoundingClientRect();
        if (pr.width < 4 || pr.height < 4) return false;
        if (r.right <= pr.left || r.left >= pr.right || r.bottom <= pr.top || r.top >= pr.bottom) return false;
      }
    }
    if (isOccludedInViewport(el, r)) return false;
    return true;
  }
  AFF.visible = visible;
  AFF.styleHidden = styleHidden;

  AFF.isCrossOriginFrame = function () {
    try {
      if (typeof window === 'undefined' || window.top === window) return false;
      return window.top.location.origin !== window.location.origin;
    } catch (e) {
      return true;
    }
  };

  AFF.isFillable = function (el) {
    if (!AFF.isField(el) || el.disabled || el.readOnly) return false;
    if (el.getAttribute('aria-hidden') === 'true' && el.tabIndex < 0) return false;
    return visible(el);
  };

  AFF.isEmpty = function (el) {
    if (el.tagName === 'SELECT') {
      if (el.selectedIndex < 0) return true;
      const o = el.options[el.selectedIndex];
      if (!o) return true;
      return o.value === '' || o.disabled || (el.selectedIndex === 0 && PLACEHOLDER_OPT.test(o.textContent.trim()));
    }
    return String(el.value || '').trim() === '';
  };

  AFF.readValue = function (el) {
    if (el.tagName === 'SELECT') {
      const o = el.options[el.selectedIndex];
      return o && o.value !== '' ? o.textContent.trim() : '';
    }
    return String(el.value || '').trim();
  };

  AFF.hint = function (el) {
    return [el.getAttribute('placeholder'), el.getAttribute('aria-label'), labelText(el), el.getAttribute('pattern')].filter(Boolean).join(' ');
  };

  AFF.formatFor = function (el, key, v) {
    if (key === 'dob') return formatDob(v, AFF.hint(el), (el.getAttribute('type') || '').toLowerCase());
    if (key === 'phone') return formatPhone(v, el.maxLength);
    return v;
  };

  AFF.learnValue = function (el, info) {
    if (!AFF.isField(el)) return '';
    const tag = el.tagName;
    const type = (el.getAttribute('type') || 'text').toLowerCase();
    if (tag === 'TEXTAREA' && info.key !== 'address1' && info.key !== 'address2') return '';
    if (type === 'date' && info.key !== 'dob') return '';
    if (info.custom && AFF.skipCustom(info)) return '';
    const raw = AFF.readValue(el);
    const mdy = /m{1,2}\W*d{1,2}\W*y/i.test(AFF.hint(el));
    return AFF.normalizeForStore(info, raw, { isSelect: tag === 'SELECT', mdy: mdy });
  };

  function nativeSet(el, v) {
    const Ctor = el.tagName === 'TEXTAREA'
      ? (typeof HTMLTextAreaElement !== 'undefined' ? HTMLTextAreaElement : null)
      : (typeof HTMLInputElement !== 'undefined' ? HTMLInputElement : null);
    const d = Ctor && Object.getOwnPropertyDescriptor(Ctor.prototype, 'value');
    if (d && d.set) d.set.call(el, v); else el.value = v;
  }

  function fire(el, v) {
    let ev;
    try { ev = new InputEvent('input', { bubbles: true, inputType: 'insertReplacementText', data: v }); } catch (e) { ev = new Event('input', { bubbles: true }); }
    el.dispatchEvent(ev);
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function resolveSelectMatches(el, value, key) {
    const opts = Array.from(el.options).filter((o) => !o.disabled && o.value !== '');
    if (!opts.length) return { ok: false };
    const mapped = opts.map((o) => ({ text: o.textContent, value: o.value, el: o }));
    if (el.multiple) {
      const wants = splitMulti(value);
      const matches = [];
      let fuzzy = false;
      for (const w of wants) {
        const m = matchOptionItem(mapped, w, key, true);
        if (m && !matches.includes(mapped[m.idx].el)) {
          matches.push(mapped[m.idx].el);
          if (m.fuzzy) fuzzy = true;
        }
      }
      if (!matches.length) return { ok: false };
      return { ok: true, multiple: true, matches: matches, display: matches.map((o) => o.textContent.trim()).join(', '), fuzzy: fuzzy, reason: fuzzy ? 'partial dropdown match' : '' };
    }
    const m = matchOptionItem(mapped, value, key, false);
    if (!m) return { ok: false };
    const opt = mapped[m.idx];
    return { ok: true, multiple: false, matches: [opt.el], value: opt.value, display: opt.text.trim() || opt.value, fuzzy: m.fuzzy, reason: m.reason };
  }

  function setSelect(el, value, key) {
    const res = resolveSelectMatches(el, value, key);
    if (!res.ok) return res;
    if (res.multiple) res.matches.forEach((o) => { o.selected = true; });
    else el.value = res.value;
    fire(el, el.value);
    return { ok: true, fuzzy: res.fuzzy, reason: res.reason };
  }

  AFF.setValue = function (el, value, key) {
    if (el.tagName === 'SELECT') return setSelect(el, value, key).ok;
    nativeSet(el, value);
    fire(el, value);
    return true;
  };

  function elementReason(el, info) {
    const type = (el && el.getAttribute && el.getAttribute('type') || '').toLowerCase();
    let reason = info.confidence === 'unsure' ? (info.reason || 'heuristic match') : '';
    if (info.key === 'dob' && type !== 'date' && !dobOrderFromHint(AFF.hint(el)).order) {
      reason = reason || 'assumed DD/MM/YYYY format';
    }
    return reason;
  }

  /** Sets field value and reports whether the formatting/option match itself introduced uncertainty. */
  AFF.fillElement = function (el, rawValue, info) {
    const v = AFF.formatFor(el, info.key, rawValue);
    let reason = elementReason(el, info);
    if (el.tagName === 'SELECT') {
      const r = setSelect(el, v, info.key);
      if (!r.ok) return { ok: false };
      if (r.fuzzy) reason = reason || r.reason || 'partial dropdown match';
      return { ok: true, unsure: !!reason, reason: reason };
    }
    nativeSet(el, v);
    fire(el, v);
    return { ok: true, unsure: !!reason, reason: reason };
  };

  AFF.snapshot = function (el) {
    if (el.tagName === 'SELECT') {
      return el.multiple ? { idxs: Array.from(el.options).map((o) => o.selected) } : { idx: el.selectedIndex };
    }
    return { v: el.value };
  };
  AFF.restore = function (el, snap) {
    if (el.tagName === 'SELECT') {
      if (snap.idxs) Array.from(el.options).forEach((o, i) => { o.selected = !!snap.idxs[i]; });
      else el.selectedIndex = snap.idx;
      fire(el, el.value);
    } else {
      nativeSet(el, snap.v); fire(el, snap.v);
    }
  };

  /** all fields in a root, including open shadow roots */
  AFF.collect = function (rootNode) {
    const fields = [];
    const shadowRoots = [];
    (function walk(r) {
      r.querySelectorAll('input,select,textarea').forEach((e) => { if (AFF.isField(e)) fields.push(e); });
      r.querySelectorAll('*').forEach((e) => {
        if (e.shadowRoot) { shadowRoots.push(e.shadowRoot); walk(e.shadowRoot); }
      });
    })(rootNode || document);
    return { fields: fields, shadowRoots: shadowRoots };
  };

  // --------------------------------------------------- unified choice controls
  const SUBMIT_PILL_RE = /^(submit|save|cancel|close|next|back|prev|previous|ok|done|reset|clear|delete|remove|edit|add|search|apply)$/i;
  const SKIP_CHROME_SEL = 'nav,header,footer,[role=navigation],[role=tablist],[role=toolbar],[role=menu],[role=menubar]';

  function visibleOrLabel(el) {
    if (visible(el)) return el;
    try {
      if (el.labels) for (const l of el.labels) if (visible(l)) return l;
    } catch (e) { /* ignore */ }
    const wrap = el.closest && el.closest('label');
    return wrap && visible(wrap) ? wrap : null;
  }

  function optionLabelText(el) {
    const parts = [];
    try { if (el.labels) for (const l of el.labels) parts.push(textWithout(l)); } catch (e) { /* ignore */ }
    if (!parts.length && el.closest) {
      const wrap = el.closest('label');
      if (wrap) parts.push(textWithout(wrap));
    }
    let t = parts.join(' ').trim() || el.getAttribute('aria-label') || '';
    if (!t && el.tagName !== 'INPUT') t = textWithout(el);
    if (!t && el.parentElement && el.tagName === 'INPUT') {
      const sib = el.nextElementSibling;
      if (sib && !sib.matches('input,select,textarea')) t = textWithout(sib);
      if (!t) t = textWithout(el.parentElement);
    }
    if (!t && el.value && el.value !== 'on') t = String(el.value);
    return String(t || '').replace(/\s+/g, ' ').trim();
  }

  function groupQuestionInfo(container, items, root) {
    const readAriaRef = (node, skipNode) => {
      if (!node || !node.getAttribute) return '';
      const lb = node.getAttribute('aria-labelledby');
      if (lb) {
        const rn = node.getRootNode ? node.getRootNode() : null;
        const txt = lb.split(/\s+/).map((id) => {
          const n = rn && rn.getElementById ? rn.getElementById(id) : null;
          if (!n || (skipNode && (n === skipNode || (skipNode.contains && skipNode.contains(n))))) return '';
          return textWithout(n);
        }).filter(Boolean).join(' ').trim();
        if (txt) return txt;
      }
      return (node.getAttribute('aria-label') || '').trim();
    };
    if (container) {
      const direct = readAriaRef(container, container);
      if (direct && direct.length <= 80) return { label: direct, nearby: '' };
      if (container.tagName === 'FIELDSET') {
        const lg = container.querySelector(':scope > legend');
        const lt = lg ? textWithout(lg) : '';
        if (lt && lt.length <= 80) return { label: lt, nearby: '' };
      }
    }
    const anchor = container || (items[0] && items[0].el);
    let cur = anchor;
    for (let depth = 0; cur && depth < 5; depth++, cur = cur.parentElement) {
      if (cur === root || cur.tagName === 'FORM' || cur.tagName === 'BODY' || cur.tagName === 'HTML') break;
      const aria = readAriaRef(cur, cur === container ? container : null);
      if (aria && aria.length <= 80) return { label: aria, nearby: '' };
      if (cur.tagName === 'FIELDSET') {
        const lg = cur.querySelector(':scope > legend');
        const lt = lg ? textWithout(lg) : '';
        if (lt && lt.length <= 80) return { label: lt, nearby: '' };
      }
      const prev = cur.previousElementSibling;
      if (prev && !prev.matches('input,select,textarea,button') && !items.some((it) => prev.contains(it.el))) {
        const pt = textWithout(prev);
        if (pt && pt.length >= 2 && pt.length <= 60) {
          const isExplicit = prev.matches('label,legend,h1,h2,h3,h4,h5,h6,[role=heading]');
          return isExplicit ? { label: pt, nearby: '' } : { label: '', nearby: pt };
        }
      }
      const head = cur.querySelector(':scope > label, :scope > legend, :scope > [role=heading], :scope > h1, :scope > h2, :scope > h3, :scope > h4, :scope > span, :scope > p, :scope > div > label, :scope > div > [role=heading]');
      if (head && !items.some((it) => head.contains(it.el) || it.el === head)) {
        const ht = textWithout(head);
        if (ht && ht.length >= 2 && ht.length <= 60) {
          const isExplicit = head.matches('label,legend,h1,h2,h3,h4,h5,h6,[role=heading]');
          return isExplicit ? { label: ht, nearby: '' } : { label: '', nearby: ht };
        }
      }
    }
    return { label: '', nearby: '' };
  }

  function isItemChecked(it) {
    const el = it.el;
    if (el.tagName === 'INPUT') return !!el.checked;
    const ac = el.getAttribute('aria-checked');
    if (ac === 'true') return true;
    if (ac === 'false') return false;
    const ap = el.getAttribute('aria-pressed');
    if (ap === 'true') return true;
    if (ap === 'false') return false;
    const as = el.getAttribute('aria-selected');
    if (as === 'true') return true;
    return el.getAttribute('data-state') === 'on';
  }

  function toggleItem(it, wantChecked) {
    if (isItemChecked(it) === wantChecked) return false;
    const target = it.target || it.el;
    target.click();
    if (it.el.tagName === 'INPUT' && !!it.el.checked !== wantChecked) {
      it.el.checked = wantChecked;
      fire(it.el, wantChecked ? 'on' : '');
    }
    return true;
  }

  function makeChoiceItem(el) {
    const target = visibleOrLabel(el);
    if (!target) return null;
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') return null;
    const text = optionLabelText(el);
    if (!text) return null;
    return { el: el, target: target, text: text, value: el.value || el.getAttribute('data-value') || '' };
  }

  function checkboxGroupContainer(el) {
    let cur = el.parentElement;
    for (let i = 0; cur && i < 3; i++, cur = cur.parentElement) {
      if (cur.tagName === 'FORM' || cur.tagName === 'BODY') break;
      if (cur.matches('[role=group],fieldset')) return cur;
      const cbs = cur.querySelectorAll('input[type=checkbox]');
      const others = cur.querySelectorAll('input:not([type=checkbox]):not([type=hidden]),select,textarea');
      if (cbs.length >= 2 && cbs.length <= 15 && others.length === 0) return cur;
    }
    return null;
  }

  // Read the currently selected/displayed value from a custom dropdown/combobox trigger.
  function customDropdownText(el) {
    // ARIA 1.2 comboboxes often expose the current value on the input itself.
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
      const v = String(el.value || '').trim();
      if (v && !PLACEHOLDER_OPT.test(v)) return v;
    }
    // Some widgets mark the selected option inside the trigger/listbox.
    const sel = el.querySelector('[role=option][aria-selected=true],[role=menuitemradio][aria-checked=true],[role=menuitemcheckbox][aria-checked=true]');
    if (sel) {
      const dv = sel.getAttribute('data-value');
      if (dv === '') return '';
      const t = (sel.getAttribute('aria-label') || textWithout(sel)).trim();
      return PLACEHOLDER_OPT.test(t) ? '' : t;
    }
    // Fallback: visible text content (button-style dropdowns); inspect the first non-empty line only.
    const raw = (el.getAttribute && el.getAttribute('aria-label') ? '' : textWithout(el, true)) || '';
    const line = raw.split('\n').map((x) => x.trim()).find(Boolean) || '';
    if (!line || line.length > 80 || PLACEHOLDER_OPT.test(line)) return '';
    return line;
  }

  const POPUP_BOX_SEL = '[role=listbox],[role=menu],[role=tree],[data-listbox],[data-radix-popper-content-wrapper],[data-radix-select-content]';
  const POPUP_CHROME_SKIP = 'nav,header,footer,[role=navigation],[role=menubar],[role=toolbar],[role=tablist]';
  const ROLE_OPT_SEL = '[role=option],[role=menuitemradio],[role=menuitemcheckbox],[role=menuitem]';
  const BOX_OPT_SEL = ROLE_OPT_SEL + ',[data-value],[data-option]';

  // Extract visible, enabled option descriptors from a list of candidate popup containers.
  function collectOptsFromBoxes(boxes, selector, trigger) {
    const opts = [];
    const seen = new Set();
    for (const box of boxes) {
      if (!box || !box.querySelectorAll) continue;
      box.querySelectorAll(selector).forEach((o) => {
        if (seen.has(o) || !visible(o)) return;
        if (o.getAttribute('aria-disabled') === 'true' || o.disabled) return;
        const owner = o.closest && o.closest('[role=listbox],[role=menu],[role=tree]');
        if (owner && owner !== trigger && owner !== box && !visible(owner)) return;
        const dv = o.getAttribute('data-value');
        if (dv === '') return;
        const txt = (o.getAttribute('aria-label') || textWithout(o) || o.textContent || '').trim().replace(/\s+/g, ' ');
        if (!txt || txt.length > 120 || PLACEHOLDER_OPT.test(txt)) return;
        seen.add(o);
        opts.push({ el: o, text: txt, value: dv || o.getAttribute('data-id') || '' });
      });
    }
    return opts;
  }

  // Return candidate option nodes for a trigger, preferring linked/local popups before document portals.
  function collectOptionNodes(trigger) {
    const cid = (trigger.getAttribute('aria-controls') || trigger.getAttribute('aria-owns') || '').trim();
    const rn = trigger.getRootNode ? trigger.getRootNode() : document;

    // 1) Explicitly referenced popup node(s).
    if (cid) {
      const explicit = [];
      cid.split(/\s+/).forEach((id) => {
        const n = (rn && rn.getElementById && rn.getElementById(id)) || (typeof document !== 'undefined' && document.getElementById ? document.getElementById(id) : null);
        if (n && !explicit.includes(n)) explicit.push(n);
      });
      const hit = collectOptsFromBoxes(explicit, BOX_OPT_SEL, trigger);
      if (hit.length) return hit;
    }

    // 2) Trigger, adjacent sibling popup, or popup containers inside the trigger wrapper.
    const localPopups = [];
    if (trigger.matches && trigger.matches('[role=listbox],[role=menu],[role=tree]')) localPopups.push(trigger);
    const sib = trigger.nextElementSibling;
    if (sib && sib.matches && sib.matches(POPUP_BOX_SEL)) localPopups.push(sib);
    const wrap = trigger.closest && trigger.closest('[role=combobox],[aria-haspopup],[data-fillonce-combobox-wrap]');
    const localScope = (wrap && wrap.parentElement) || wrap;
    if (localScope && localScope.querySelectorAll) {
      localScope.querySelectorAll(POPUP_BOX_SEL).forEach((lb) => {
        if (!localPopups.includes(lb) && (visible(lb) || lb.querySelector(ROLE_OPT_SEL))) localPopups.push(lb);
      });
    }
    const localHit = collectOptsFromBoxes(localPopups, BOX_OPT_SEL, trigger)
      .concat(collectOptsFromBoxes([trigger, wrap].filter(Boolean), ROLE_OPT_SEL, trigger));
    if (localHit.length) {
      const dedup = [];
      const seen = new Set();
      for (const o of localHit) if (!seen.has(o.el)) { seen.add(o.el); dedup.push(o); }
      return dedup;
    }

    // 3) Document/root portal fallback, excluding page chrome/navigation bars.
    const portals = [];
    const scanRoot = (root) => {
      if (!root || !root.querySelectorAll) return;
      root.querySelectorAll(POPUP_BOX_SEL).forEach((lb) => {
        if (lb.closest && lb.closest(POPUP_CHROME_SKIP)) return;
        if (!portals.includes(lb) && (visible(lb) || lb.querySelector(ROLE_OPT_SEL))) portals.push(lb);
      });
    };
    scanRoot(rn);
    if (typeof document !== 'undefined' && rn !== document) scanRoot(document);
    return collectOptsFromBoxes(portals, BOX_OPT_SEL, trigger);
  }

  // Read native <datalist> option descriptors attached to an <input list="...">.
  function collectDatalistOptions(el) {
    const listId = el && el.getAttribute && el.getAttribute('list');
    if (!listId) return [];
    const rn = el.getRootNode ? el.getRootNode() : (typeof document !== 'undefined' ? document : null);
    const dl = (rn && rn.getElementById && rn.getElementById(listId)) || (typeof document !== 'undefined' && document.getElementById ? document.getElementById(listId) : null);
    if (!dl || dl.tagName !== 'DATALIST') return [];
    return Array.from(dl.querySelectorAll('option'))
      .filter((o) => !o.disabled)
      .map((o) => {
        const val = String(o.value || '').trim();
        const txt = String(o.textContent || (o.getAttribute && o.getAttribute('label')) || val).trim();
        return { el: o, text: txt || val, value: val };
      })
      .filter((o) => o.value || o.text);
  }

  // Wait briefly for async option lists to render after opening/filtering.
  async function waitForOptions(trigger, timeoutMs) {
    const deadline = Date.now() + (timeoutMs || 700);
    let opts = collectOptionNodes(trigger);
    while (!opts.length && Date.now() < deadline) {
      await new Promise((res) => setTimeout(res, 60));
      opts = collectOptionNodes(trigger);
    }
    return opts;
  }

  // Detect a real combobox/searchable dropdown input.
  function isComboboxInput(el) {
    if (!el || !el.tagName) return false;
    const tag = el.tagName;
    const role = (el.getAttribute('role') || '').toLowerCase();
    if (role === 'combobox') return true;
    if (tag !== 'INPUT' && tag !== 'TEXTAREA') return false;
    const type = (el.getAttribute('type') || 'text').toLowerCase();
    if (tag === 'INPUT' && !TEXT_TYPES.has(type) && type !== 'search') return false;
    // Native datalist-backed input.
    if (el.getAttribute('list')) return true;
    // ARIA combobox patterns.
    if (el.getAttribute('aria-controls') && (el.getAttribute('aria-expanded') !== null || el.getAttribute('aria-autocomplete'))) return true;
    if (el.getAttribute('aria-haspopup') === 'listbox') return true;
    return false;
  }

  function collectNodeControls(r, controls) {
    const usedEls = new Set();

    // Shared helpers for stable grouping and safe DOM traversal.
    const formIds = new WeakMap();
    let nextFormId = 1;
    const formKey = (f, name) => {
      if (!f) return 'n:' + name;
      let id = formIds.get(f);
      if (!id) { id = nextFormId++; formIds.set(f, id); }
      return 'f' + id + ':' + name;
    };
    const ariaHandled = new Set();
    const hasNativeInput = (node) => node.querySelector && !!node.querySelector('input,select,textarea');
    const inChrome = (node) => !!(node.closest && node.closest(SKIP_CHROME_SEL));

    // 1. Native text-like inputs, textareas, selects, and combobox inputs.
    r.querySelectorAll('input,select,textarea').forEach((el) => {
      if (!el || usedEls.has(el)) return;
      if (isSearchOrChrome(el)) return;
      const tag = el.tagName;
      // Native select.
      if (tag === 'SELECT') {
        usedEls.add(el);
        controls.push({ kind: 'select', el: el, focusEl: el, root: r });
        return;
      }
      // Combobox/searchable dropdown (including datalist-backed inputs).
      if (isComboboxInput(el)) {
        if (!visible(el) || el.disabled || el.readOnly) return;
        usedEls.add(el);
        ariaHandled.add(el);
        const isDatalist = !!(el.getAttribute && el.getAttribute('list'));
        controls.push({
          kind: isDatalist ? 'datalist' : 'combobox',
          customAria: !isDatalist,
          el: el,
          focusEl: el,
          inputEl: el,
          root: r
        });
        return;
      }
      // Plain text-like field.
      if (AFF.isField(el)) {
        usedEls.add(el);
        controls.push({ kind: 'text', el: el, focusEl: el, root: r });
      }
    });

    // 1b. ARIA/contenteditable comboboxes (role=combobox on non-input element).
    r.querySelectorAll('[role=combobox]').forEach((el) => {
      if (usedEls.has(el) || ariaHandled.has(el) || inChrome(el)) return;
      if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return;
      if (!visible(el) || el.getAttribute('aria-disabled') === 'true') return;
      // Prefer an inner editable/input if present (common React/MUI pattern).
      const inner = el.querySelector('input:not([type=hidden]),textarea,[contenteditable="true"]');
      const inputEl = (inner && visible(inner) && !inner.disabled && !inner.readOnly) ? inner : null;
      usedEls.add(el);
      if (inputEl) usedEls.add(inputEl);
      ariaHandled.add(el);
      controls.push({ kind: 'combobox', customAria: true, el: el, focusEl: inputEl || el, inputEl: inputEl, root: r });
    });

    // 2. Native radios grouped by (form, name) or container.
    const radioGroups = new Map();
    r.querySelectorAll('input[type=radio]').forEach((el) => {
      usedEls.add(el);
      if (isSearchOrChrome(el)) return;
      const it = makeChoiceItem(el);
      if (!it) return;
      const box = el.closest('[role=radiogroup],fieldset');
      const key = el.name ? formKey(el.form, el.name) : box;
      if (!key) return;
      if (!radioGroups.has(key)) radioGroups.set(key, { name: el.name || '', container: box, items: [] });
      radioGroups.get(key).items.push(it);
    });
    for (const g of radioGroups.values()) {
      if (g.items.length < 2) continue;
      controls.push({ kind: 'radio', customAria: false, name: g.name, container: g.container, items: g.items, el: g.container || g.items[0].target, focusEl: g.items[0].el, root: r });
    }

    // 3. Native checkboxes (groups vs standalone). Switch-like checkboxes are exposed as "switch".
    const cbByName = new Map();
    const allCbs = Array.from(r.querySelectorAll('input[type=checkbox]'));
    allCbs.forEach((el) => {
      if (!el.name) return;
      const nk = formKey(el.form, el.name);
      cbByName.set(nk, (cbByName.get(nk) || 0) + 1);
    });
    const cbGroups = new Map();
    const standaloneCbs = [];
    allCbs.forEach((el) => {
      usedEls.add(el);
      if (isSearchOrChrome(el)) return;
      const it = makeChoiceItem(el);
      if (!it) return;
      const nk = el.name ? formKey(el.form, el.name) : '';
      const box = checkboxGroupContainer(el);
      const key = (nk && cbByName.get(nk) >= 2) ? nk : box;
      if (key) {
        if (!cbGroups.has(key)) cbGroups.set(key, { name: el.name || '', container: box, items: [] });
        cbGroups.get(key).items.push(it);
      } else {
        standaloneCbs.push(it);
      }
    });
    for (const g of cbGroups.values()) {
      if (g.items.length >= 2) {
        controls.push({ kind: 'checkgroup', customAria: false, name: g.name, container: g.container, items: g.items, el: g.container || g.items[0].target, focusEl: g.items[0].el, root: r });
      } else if (g.items.length === 1) {
        standaloneCbs.push(g.items[0]);
      }
    }
    for (const it of standaloneCbs) {
      const role = (it.el.getAttribute && it.el.getAttribute('role') || '').toLowerCase();
      const isSwitch = role === 'switch' || !!(it.el.closest && it.el.closest('[role=switch]'));
      controls.push({ kind: isSwitch ? 'switch' : 'checkbox', customAria: false, name: it.el.name || '', items: [it], el: it.el, focusEl: it.el, target: it.target, root: r });
    }

    // 4. ARIA radio groups, checkbox groups, switches, and choice pill groups (skip native-backed ones).
    r.querySelectorAll('[role=radiogroup]').forEach((grp) => {
      if (inChrome(grp) || hasNativeInput(grp)) return;
      const items = [];
      grp.querySelectorAll('[role=radio]').forEach((opt) => {
        if (ariaHandled.has(opt)) return;
        const it = makeChoiceItem(opt);
        if (it) { ariaHandled.add(opt); items.push(it); }
      });
      if (items.length >= 2) {
        controls.push({ kind: 'radio', customAria: true, name: '', container: grp, items: items, el: grp, focusEl: items[0].el, root: r });
      }
    });

    r.querySelectorAll('[role=group],[role=list]').forEach((grp) => {
      if (inChrome(grp) || hasNativeInput(grp)) return;
      const items = [];
      grp.querySelectorAll('[role=checkbox]').forEach((opt) => {
        if (ariaHandled.has(opt)) return;
        const it = makeChoiceItem(opt);
        if (it) { ariaHandled.add(opt); items.push(it); }
      });
      if (items.length >= 2) {
        controls.push({ kind: 'checkgroup', customAria: true, name: '', container: grp, items: items, el: grp, focusEl: items[0].el, root: r });
      }
    });

    // ARIA switches (treat as single boolean controls).
    r.querySelectorAll('[role=switch]').forEach((opt) => {
      if (ariaHandled.has(opt) || inChrome(opt) || hasNativeInput(opt)) return;
      const it = makeChoiceItem(opt);
      if (it) {
        ariaHandled.add(opt);
        controls.push({ kind: 'switch', customAria: true, name: '', items: [it], el: opt, focusEl: opt, target: it.target, root: r });
      }
    });

    r.querySelectorAll('[role=checkbox]').forEach((opt) => {
      if (ariaHandled.has(opt) || inChrome(opt) || hasNativeInput(opt) || (opt.closest && opt.closest('label'))) return;
      const it = makeChoiceItem(opt);
      if (it) {
        ariaHandled.add(opt);
        controls.push({ kind: 'checkbox', customAria: true, name: '', items: [it], el: opt, focusEl: opt, target: it.target, root: r });
      }
    });

    // Toggle-button choice pills ([aria-pressed]) sharing a parent.
    const pillParents = new Set();
    r.querySelectorAll('button[aria-pressed],[role=button][aria-pressed]').forEach((btn) => {
      if (!ariaHandled.has(btn) && !inChrome(btn) && btn.parentElement) pillParents.add(btn.parentElement);
    });
    for (const parent of pillParents) {
      const rawBtns = Array.from(parent.children).filter((c) => c.matches && c.matches('button[aria-pressed],[role=button][aria-pressed]'));
      if (rawBtns.length < 2 || rawBtns.length > 15) continue;
      const items = [];
      let bad = false;
      for (const b of rawBtns) {
        const it = makeChoiceItem(b);
        if (!it || it.text.length > 40 || SUBMIT_PILL_RE.test(it.text)) { bad = true; break; }
        items.push(it);
      }
      if (!bad && items.length >= 2) {
        items.forEach((it) => ariaHandled.add(it.el));
        controls.push({ kind: 'pills', customAria: true, name: '', container: parent, items: items, el: parent, focusEl: items[0].el, root: r });
      }
    }

    // 5. Custom ARIA dropdown triggers ([role=listbox] trigger, [aria-haspopup=listbox/menu]).
    r.querySelectorAll('[role=listbox],[aria-haspopup=listbox],[aria-haspopup=menu],[aria-haspopup=true]').forEach((el) => {
      if (ariaHandled.has(el) || usedEls.has(el) || inChrome(el)) return;
      if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return;
      // Skip actual option nodes; we want triggers/containers.
      if (el.matches && el.matches('[role=option],[role=menuitem],[role=menuitemradio],[role=menuitemcheckbox]')) return;
      if (el.closest && el.closest('[role=listbox],[aria-haspopup=listbox]') !== el && el.getAttribute('aria-haspopup') !== 'listbox' && el.getAttribute('aria-haspopup') !== 'menu') return;
      if (!visible(el) || el.getAttribute('aria-disabled') === 'true') return;
      const prevHasPopup = el.previousElementSibling && /^(listbox|menu|true)$/i.test(el.previousElementSibling.getAttribute('aria-haspopup') || '');
      if (el.getAttribute('role') === 'listbox' && prevHasPopup) return;
      ariaHandled.add(el);
      controls.push({ kind: 'customselect', customAria: true, el: el, focusEl: el, root: r });
    });
  }

  AFF.collectControls = function (rootNode) {
    const controls = [];
    const shadowRoots = [];
    (function walk(r) {
      collectNodeControls(r, controls);
      r.querySelectorAll('*').forEach((e) => {
        if (e.shadowRoot) { shadowRoots.push(e.shadowRoot); walk(e.shadowRoot); }
      });
    })(rootNode || document);
    return { controls: controls, shadowRoots: shadowRoots };
  };

  function detectSplitDobPart(el, lb) {
    const selfSig = words([el.getAttribute('placeholder'), el.getAttribute('aria-label'), lb.label, lb.nearby, el.name, el.id].filter(Boolean).join(' '));
    let part = '';
    if (/^(?:dd|day)$/.test(selfSig)) part = 'dobDay';
    else if (/^(?:mm|month)$/.test(selfSig)) part = 'dobMonth';
    else if (/^(?:yy|yyyy|year)$/.test(selfSig)) part = 'dobYear';
    if (!part) return '';
    const box = el.closest && el.closest('fieldset,div,td,li');
    const wrap = (box && box.parentElement && box.parentElement.querySelectorAll('input,select').length <= 6) ? box.parentElement : box;
    if (!wrap) return '';
    const ctxText = words(textWithout(wrap) + ' ' + Array.from(wrap.querySelectorAll('input,select')).map((n) => [n.getAttribute('placeholder'), n.name, n.id].join(' ')).join(' '));
    if (/\b(dob|birth|bday)\b/.test(ctxText)) return part;
    if (/\b(?:dd|day)\b/.test(ctxText) && /\b(?:mm|month)\b/.test(ctxText) && /\b(?:yy|yyyy|year)\b/.test(ctxText)) return part;
    return '';
  }

  const DIAL_CODES = {
    india: '+91', unitedstates: '+1', usa: '+1', us: '+1', canada: '+1',
    unitedkingdom: '+44', uk: '+44', australia: '+61', germany: '+49', france: '+33',
    singapore: '+65', uae: '+971', unitedarabemirates: '+971', bangladesh: '+880',
    pakistan: '+92', nepal: '+977', srilanka: '+94', japan: '+81', china: '+86'
  };
  AFF.derivePhoneCode = function (phone, country) {
    const m = String(phone || '').trim().match(/^\+(\d{1,3})[\s-]/);
    if (m) return '+' + m[1];
    const d = String(phone || '').replace(/\D/g, '');
    if (d.length === 12 && d.startsWith('91')) return '+91';
    const c = words(country).replace(/\s+/g, '');
    return DIAL_CODES[c] || '';
  };

  function controlToParts(ctrl) {
    // Native text/select and combobox/datalist inputs share the same label/attribute surface.
    if (ctrl.kind === 'text' || ctrl.kind === 'select' || ctrl.kind === 'combobox' || ctrl.kind === 'datalist') {
      const el = ctrl.inputEl || ctrl.el;
      const lb = labelInfo(el);
      return {
        type: ctrl.kind === 'select' ? 'select' : (ctrl.kind === 'combobox' || ctrl.kind === 'datalist' ? 'combobox' : (el.getAttribute('type') || 'text')),
        autocomplete: (el.getAttribute && el.getAttribute('autocomplete')) || '',
        label: lb.label,
        nearby: lb.nearby,
        aria: (el.getAttribute && el.getAttribute('aria-label')) || '',
        placeholder: (el.getAttribute && el.getAttribute('placeholder')) || '',
        title: (el.getAttribute && el.getAttribute('title')) || '',
        name: (el.getAttribute && el.getAttribute('name')) || '',
        id: el.id || '',
        splitDobPart: detectSplitDobPart(el, lb)
      };
    }
    // Single boolean controls (checkbox/switch).
    if (ctrl.kind === 'checkbox' || ctrl.kind === 'switch') {
      const it = ctrl.items[0];
      const el = ctrl.el || it.el;
      const lb = labelInfo(el);
      return {
        type: 'checkbox',
        autocomplete: (el.getAttribute && el.getAttribute('autocomplete')) || '',
        label: lb.label || (it && it.text) || '',
        nearby: lb.nearby,
        aria: (el.getAttribute && el.getAttribute('aria-label')) || '',
        placeholder: '',
        title: (el.getAttribute && el.getAttribute('title')) || '',
        name: ctrl.name || (el.getAttribute && el.getAttribute('name')) || '',
        id: (el && el.id) || ''
      };
    }
    // Group/choice controls (radio, checkgroup, pills, customselect).
    const q = groupQuestionInfo(ctrl.container || ((ctrl.kind === 'customselect' || ctrl.kind === 'combobox') ? ctrl.el : null), ctrl.items || [], ctrl.root);
    return {
      type: ctrl.kind === 'pills' ? 'radio' : ctrl.kind,
      autocomplete: (ctrl.el && ctrl.el.getAttribute && ctrl.el.getAttribute('autocomplete')) || '',
      label: q.label,
      nearby: q.nearby,
      aria: '',
      placeholder: '',
      title: '',
      name: ctrl.name || '',
      id: (ctrl.container && ctrl.container.id) || (ctrl.el && ctrl.el.id) || ''
    };
  }

  AFF.classifyControl = function (ctrl, ctx) {
    return classifyParts(controlToParts(ctrl), ctx);
  };

  AFF.detectPageContext = function (host, title, controls) {
    return AFF.detectContextFromParts(host, title, (controls || []).map(controlToParts));
  };

  AFF.isControlFillable = function (ctrl) {
    if (!ctrl) return false;
    if (ctrl.kind === 'text' || ctrl.kind === 'select') return AFF.isFillable(ctrl.el);
    if (ctrl.kind === 'combobox' || ctrl.kind === 'datalist') {
      const el = ctrl.inputEl || ctrl.el;
      if (!el || el.disabled || el.readOnly) return false;
      if (el.getAttribute && el.getAttribute('aria-hidden') === 'true' && el.tabIndex < 0) return false;
      return visible(el);
    }
    if (ctrl.kind === 'customselect') return visible(ctrl.el) && ctrl.el.getAttribute('aria-disabled') !== 'true';
    return !!(ctrl.items && ctrl.items.length);
  };

  AFF.isControlEmpty = function (ctrl) {
    if (ctrl.kind === 'text' || ctrl.kind === 'select') {
      if (ctrl.kind === 'select' && ctrl.el.multiple) {
        return Array.from(ctrl.el.selectedOptions).every((o) => o.value === '' || o.disabled);
      }
      return AFF.isEmpty(ctrl.el);
    }
    if (ctrl.kind === 'combobox' || ctrl.kind === 'datalist') {
      const el = ctrl.inputEl || ctrl.el;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) return !String(el.value || '').trim();
      return !customDropdownText(ctrl.el);
    }
    if (ctrl.kind === 'customselect') return !customDropdownText(ctrl.el);
    return !ctrl.items.some(isItemChecked);
  };

  AFF.readControlValue = function (ctrl) {
    if (ctrl.kind === 'text' || ctrl.kind === 'select') {
      if (ctrl.kind === 'select' && ctrl.el.multiple) {
        return Array.from(ctrl.el.selectedOptions)
          .filter((o) => o.value !== '' && !PLACEHOLDER_OPT.test(o.textContent.trim()))
          .map((o) => o.textContent.trim()).join(', ');
      }
      return AFF.readValue(ctrl.el);
    }
    if (ctrl.kind === 'combobox' || ctrl.kind === 'datalist') {
      const el = ctrl.inputEl || ctrl.el;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) {
        const v = String(el.value || '').trim();
        if (v) return v;
      }
      return customDropdownText(ctrl.el);
    }
    if (ctrl.kind === 'checkbox' || ctrl.kind === 'switch') return isItemChecked(ctrl.items[0]) ? 'Yes' : 'No';
    if (ctrl.kind === 'customselect') return customDropdownText(ctrl.el);
    return ctrl.items.filter(isItemChecked).map((it) => it.text).filter((t) => !PLACEHOLDER_OPT.test(t)).join(', ');
  };

  AFF.learnControl = function (ctrl, info, onlyCheckedSingleCb) {
    if (ctrl.kind === 'text' || ctrl.kind === 'select') return AFF.learnValue(ctrl.el, info);
    if (info.custom && AFF.skipCustom(info)) return '';
    if (ctrl.kind === 'combobox' || ctrl.kind === 'datalist') {
      const raw = AFF.readControlValue(ctrl);
      if (!raw) return '';
      return AFF.normalizeForStore(info, raw, { isSelect: true });
    }
    if (ctrl.kind === 'checkbox' || ctrl.kind === 'switch') {
      const checked = isItemChecked(ctrl.items[0]);
      if (onlyCheckedSingleCb && !checked) return '';
      return checked ? 'Yes' : 'No';
    }
    const raw = AFF.readControlValue(ctrl);
    if (!raw) return '';
    return AFF.normalizeForStore(info, raw, { isSelect: ctrl.kind === 'customselect', isGroup: ctrl.kind === 'checkgroup' || ctrl.kind === 'pills' });
  };

  AFF.snapshotControl = function (ctrl) {
    if (ctrl.kind === 'text' || ctrl.kind === 'select') return AFF.snapshot(ctrl.el);
    if (ctrl.kind === 'combobox' || ctrl.kind === 'datalist') {
      const el = ctrl.inputEl || ctrl.el;
      return { v: (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) ? el.value : '', text: customDropdownText(ctrl.el) };
    }
    if (ctrl.kind === 'customselect') return { text: customDropdownText(ctrl.el) };
    return { states: ctrl.items.map(isItemChecked) };
  };

  AFF.restoreControl = function (ctrl, snap) {
    if (ctrl.kind === 'text' || ctrl.kind === 'select') { AFF.restore(ctrl.el, snap); return; }
    if (ctrl.kind === 'combobox' || ctrl.kind === 'datalist') {
      // Best-effort restore for searchable inputs; custom popups can't be perfectly rewound.
      const el = ctrl.inputEl || ctrl.el;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') && snap && ('v' in snap)) {
        try { nativeSet(el, snap.v || ''); fire(el, snap.v || ''); } catch (e) { /* ignore */ }
      }
      return;
    }
    if (ctrl.kind === 'customselect') return;
    if (!snap || !snap.states) return;
    if (ctrl.kind === 'radio') {
      const prevIdx = snap.states.indexOf(true);
      if (prevIdx >= 0) { toggleItem(ctrl.items[prevIdx], true); return; }
      ctrl.items.forEach((it) => {
        if (!isItemChecked(it)) return;
        if (it.el.tagName === 'INPUT') { it.el.checked = false; fire(it.el, ''); }
        else if (it.el.getAttribute('aria-checked')) it.el.setAttribute('aria-checked', 'false');
      });
      return;
    }
    // checkbox/checkgroup/pills/switch: toggle items back to snapshot.
    ctrl.items.forEach((it, i) => toggleItem(it, !!snap.states[i]));
  };

  // Backwards-compatible name used by older call sites/tests.
  function findListboxOptions(trigger) {
    return collectOptionNodes(trigger);
  }

  // Click-like activation that works for div/button triggers.
  function activateEl(el) {
    if (!el) return;
    try { el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window })); } catch (e) { /* ignore */ }
    try { el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window })); } catch (e) { /* ignore */ }
    try { el.click(); } catch (e) { /* ignore */ }
  }

  // Best-effort open for custom dropdown/combobox popups.
  async function openDropdown(trigger, inputEl) {
    const focusEl = inputEl || trigger;
    try { focusEl.focus && focusEl.focus({ preventScroll: true }); } catch (e) { try { focusEl.focus && focusEl.focus(); } catch (_) {} }
    let opts = collectOptionNodes(trigger);
    if (opts.length) return { opened: true, opts: opts };
    activateEl(trigger);
    opts = collectOptionNodes(trigger);
    if (opts.length) return { opened: true, opts: opts };
    // Some widgets only open on keyboard interaction.
    try { focusEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })); } catch (e) { /* ignore */ }
    opts = await waitForOptions(trigger, 450);
    if (opts.length) return { opened: true, opts: opts };
    // Retry click only if trigger does not already report expanded=true (avoids toggling button menus closed).
    if (!(trigger.getAttribute && trigger.getAttribute('aria-expanded') === 'true')) {
      activateEl(trigger);
      opts = await waitForOptions(trigger, 500);
    }
    return { opened: !!opts.length, opts: opts };
  }

  // Close popup best-effort (avoid leaking open menus).
  function closeDropdown(trigger, inputEl) {
    const el = inputEl || trigger;
    try { el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); } catch (e) { /* ignore */ }
    if (trigger && trigger.getAttribute && trigger.getAttribute('aria-expanded') === 'true') {
      try { activateEl(trigger); } catch (e) { /* ignore */ }
    }
  }

  async function fillCustomSelect(ctrl, rawValue, info, baseReason) {
    const trigger = ctrl.el;
    let opts = findListboxOptions(trigger);
    let opened = false;
    if (!opts.length) {
      const r = await openDropdown(trigger, ctrl.inputEl);
      opts = r.opts;
      opened = r.opened || opts.length > 0;
    }
    const m = matchOptionItem(opts, rawValue, info.key, true);
    if (!m) {
      if (opened) closeDropdown(trigger, ctrl.inputEl);
      return { ok: false };
    }
    // Click the option node; fall back to keyboard Enter on the focused trigger.
    try {
      activateEl(opts[m.idx].el);
    } catch (e) {
      try { (ctrl.inputEl || trigger).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); } catch (_) { /* ignore */ }
    }
    return { ok: true, unsure: true, reason: baseReason || m.reason || 'custom dropdown' };
  }

  // Compute planned fill for native <datalist>-backed inputs without mutating DOM or ARIA polling.
  function resolveDatalistPlan(ctrl, rawValue, info) {
    const el = ctrl.inputEl || ctrl.el;
    if (!el) return { ok: false };
    const baseReason = info.confidence === 'unsure' ? (info.reason || 'heuristic match') : '';
    const v = AFF.formatFor(el, info.key, rawValue);
    const opts = collectDatalistOptions(el);
    if (!opts.length) return { ok: true, value: v, display: v, unsure: !!baseReason, reason: baseReason, highlightEl: el };
    const m = matchOptionItem(opts, v, info.key, true);
    const chosen = m ? (opts[m.idx].value || opts[m.idx].text) : v;
    const reason = baseReason || (m ? m.reason : 'typed into datalist (no listed match)');
    return { ok: true, value: chosen, display: chosen, unsure: !!reason, reason: reason, highlightEl: el };
  }

  // Fill native <datalist>-backed inputs directly against their <option> suggestions without ARIA polling.
  function fillDatalist(ctrl, rawValue, info) {
    const plan = resolveDatalistPlan(ctrl, rawValue, info);
    if (!plan.ok) return { ok: false };
    nativeSet(plan.highlightEl, plan.value);
    fire(plan.highlightEl, plan.value);
    return { ok: true, unsure: plan.unsure, reason: plan.reason, highlightEl: plan.highlightEl };
  }

  // Fill ARIA combobox / searchable dropdown. Tries to type/filter then select a real option.
  async function fillCombobox(ctrl, rawValue, info) {
    const trigger = ctrl.el;
    const inputEl = ctrl.inputEl || (trigger.tagName === 'INPUT' || trigger.tagName === 'TEXTAREA' ? trigger : null);
    const baseReason = info.confidence === 'unsure' ? (info.reason || 'heuristic match') : '';
    let opts = findListboxOptions(trigger);
    let opened = false;

    // Open popup if no options are currently visible.
    if (!opts.length) {
      const r = await openDropdown(trigger, inputEl);
      opts = r.opts;
      opened = r.opened || opts.length > 0;
    }

    // If we have a real input, type the value to filter remote/virtualized option lists.
    let typed = false;
    if (inputEl) {
      try {
        inputEl.focus && inputEl.focus({ preventScroll: true });
      } catch (e) { try { inputEl.focus && inputEl.focus(); } catch (_) {} }
      // Only type when empty or different to avoid clobbering unrelated user input.
      const cur = String(inputEl.value || '').trim();
      if (!cur || words(cur) !== words(rawValue)) {
        try { nativeSet(inputEl, ''); fire(inputEl, ''); } catch (e) { /* ignore */ }
        try { nativeSet(inputEl, String(rawValue)); fire(inputEl, String(rawValue)); } catch (e) { /* ignore */ }
        typed = true;
        // Give async option filtering time to render.
        opts = await waitForOptions(trigger, 850);
      }
    }

    // Try matching currently visible options.
    let m = matchOptionItem(opts, rawValue, info.key, true);
    // If no match after typing, wait a bit more (slow remote comboboxes).
    if (!m && typed) {
      opts = await waitForOptions(trigger, 500);
      m = matchOptionItem(opts, rawValue, info.key, true);
    }

    if (m) {
      try { activateEl(opts[m.idx].el); } catch (e) { /* ignore */ }
      // Send Enter only if clicking the option left the popup expanded, then blur cleanly.
      if (inputEl) {
        if (trigger.getAttribute && trigger.getAttribute('aria-expanded') === 'true') {
          try { inputEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); } catch (e) { /* ignore */ }
        }
        try { inputEl.blur && inputEl.blur(); } catch (e) { /* ignore */ }
      }
      const reason = baseReason || m.reason || (typed ? 'typed & selected dropdown option' : 'custom dropdown');
      return { ok: true, unsure: true, reason: reason, highlightEl: inputEl || trigger };
    }

    // Fallback: if we typed into a combobox but no option node matched/clicked, keep typed value and mark unsure.
    if (typed && inputEl && String(inputEl.value || '').trim()) {
      try { inputEl.blur && inputEl.blur(); } catch (e) { /* ignore */ }
      return { ok: true, unsure: true, reason: baseReason || 'typed into combobox (no exact option match)', highlightEl: inputEl };
    }

    if (opened) closeDropdown(trigger, inputEl);
    return { ok: false };
  }

  function resolveGroupPlan(ctrl, rawValue, info) {
    let reason = info.confidence === 'unsure' ? (info.reason || 'heuristic match') : '';
    if (ctrl.kind === 'checkgroup' || (ctrl.kind === 'pills' && splitMulti(rawValue).length > 1)) {
      const wants = splitMulti(rawValue);
      const picked = [];
      let fuzzy = false;
      for (const w of wants) {
        const m = matchOptionItem(ctrl.items, w, info.key, true);
        const it = m && ctrl.items[m.idx];
        if (it && !isItemChecked(it) && !picked.includes(it)) {
          picked.push(it);
          if (m.fuzzy) fuzzy = true;
        }
      }
      if (!picked.length) return { ok: false };
      if (fuzzy) reason = reason || 'partial option match';
      return { ok: true, picked: picked, display: picked.map((it) => it.text).join(', '), unsure: !!reason, reason: reason };
    }
    const m = matchOptionItem(ctrl.items, rawValue, info.key, ctrl.customAria);
    if (!m) return { ok: false };
    const it = ctrl.items[m.idx];
    if (isItemChecked(it)) return { ok: false };
    if (m.fuzzy) reason = reason || m.reason || 'partial option match';
    return { ok: true, picked: [it], display: it.text || String(rawValue), unsure: !!reason, reason: reason };
  }

  /** Computes { ok, display, unsure, reason } for preview alerts without mutating the DOM. */
  AFF.previewControl = function (ctrl, rawValue, info) {
    info = info || {};
    if (!ctrl) return { ok: false };
    let reason = info.confidence === 'unsure' ? (info.reason || 'heuristic match') : '';
    if (ctrl.kind === 'text') {
      const v = AFF.formatFor(ctrl.el, info.key, rawValue);
      return { ok: true, display: v, unsure: !!(reason = elementReason(ctrl.el, info)), reason: reason };
    }
    if (ctrl.kind === 'select') {
      const v = AFF.formatFor(ctrl.el, info.key, rawValue);
      const res = resolveSelectMatches(ctrl.el, v, info.key);
      if (!res.ok) return { ok: false };
      if (res.fuzzy) reason = reason || res.reason || 'partial dropdown match';
      return { ok: true, display: res.display, unsure: !!reason, reason: reason };
    }
    if (ctrl.kind === 'datalist') return resolveDatalistPlan(ctrl, rawValue, info);
    if (ctrl.kind === 'checkbox' || ctrl.kind === 'switch') {
      if (normalizeBool(rawValue) !== 'yes') return { ok: false };
      return { ok: true, display: 'Yes', unsure: !!reason, reason: reason };
    }
    if (ctrl.kind === 'combobox' || ctrl.kind === 'customselect') {
      const staticOpts = ctrl.kind === 'customselect' ? collectStaticRoleOpts(ctrl.el) : [];
      if (staticOpts.length) {
        const m = matchOptionItem(staticOpts, rawValue, info.key, true);
        if (!m) return { ok: false };
        return { ok: true, display: staticOpts[m.idx].text, unsure: true, reason: reason || m.reason || 'custom dropdown' };
      }
      return { ok: true, display: String(rawValue), unsure: true, reason: reason || (ctrl.kind === 'combobox' ? 'searchable dropdown' : 'custom dropdown') };
    }
    return resolveGroupPlan(ctrl, rawValue, info);
  };

  /** Fills any control kind and returns a Promise resolving to { ok, unsure, reason, highlightEl }. */
  AFF.fillControl = async function (ctrl, rawValue, info) {
    info = info || {};
    // Native text/select inputs.
    if (ctrl.kind === 'text' || ctrl.kind === 'select') {
      const r = AFF.fillElement(ctrl.el, rawValue, info);
      return Object.assign(r, { highlightEl: ctrl.el });
    }

    let reason = info.confidence === 'unsure' ? (info.reason || 'heuristic match') : '';

    // Native <datalist>-backed input or ARIA combobox/searchable dropdown.
    if (ctrl.kind === 'datalist') return fillDatalist(ctrl, rawValue, info);
    if (ctrl.kind === 'combobox') return fillCombobox(ctrl, rawValue, info);

    // Single boolean control (checkbox or ARIA/native switch).
    if (ctrl.kind === 'checkbox' || ctrl.kind === 'switch') {
      if (normalizeBool(rawValue) !== 'yes') return { ok: false };
      if (!toggleItem(ctrl.items[0], true)) return { ok: false };
      return { ok: true, unsure: !!reason, reason: reason, highlightEl: ctrl.items[0].target };
    }

    // Custom dropdown trigger (button/listbox/menu style).
    if (ctrl.kind === 'customselect') {
      const r = await fillCustomSelect(ctrl, rawValue, info, reason);
      return Object.assign(r, { highlightEl: ctrl.el });
    }

    // Choice groups (checkbox groups, radios, pills).
    const plan = resolveGroupPlan(ctrl, rawValue, info);
    if (!plan.ok) return { ok: false };
    const toggled = plan.picked.filter((it) => toggleItem(it, true)).map((it) => it.target);
    if (!toggled.length) return { ok: false };
    const highlightEl = toggled.length === 1 ? toggled[0] : (ctrl.container || toggled[0]);
    return { ok: true, unsure: plan.unsure, reason: plan.reason, highlightEl: highlightEl };
  };

  function collectStaticRoleOpts(trigger) {
    if (!trigger || !trigger.getAttribute) return [];
    const cid = (trigger.getAttribute('aria-controls') || trigger.getAttribute('aria-owns') || '').trim();
    const rn = trigger.getRootNode ? trigger.getRootNode() : (typeof document !== 'undefined' ? document : null);
    const boxes = [];
    const addBox = (n) => { if (n && !boxes.includes(n)) boxes.push(n); };
    if (cid && rn && rn.getElementById) cid.split(/\s+/).forEach((id) => addBox(rn.getElementById(id)));
    if (trigger.nextElementSibling && trigger.nextElementSibling.matches && trigger.nextElementSibling.matches('[role=listbox],[role=menu]')) addBox(trigger.nextElementSibling);
    addBox(trigger);
    const out = [];
    const seen = new Set();
    for (const box of boxes) {
      if (!box.querySelectorAll) continue;
      box.querySelectorAll('[role=option],[role=menuitemradio],[role=menuitemcheckbox]').forEach((o) => {
        if (seen.has(o) || o.getAttribute('aria-disabled') === 'true') return;
        const dv = o.getAttribute('data-value');
        if (dv === '') return;
        const txt = (o.getAttribute('aria-label') || textWithout(o) || o.textContent || '').trim().replace(/\s+/g, ' ');
        if (!txt || txt.length > 80 || PLACEHOLDER_OPT.test(txt)) return;
        seen.add(o);
        out.push({ text: txt, value: dv || '' });
      });
    }
    return out;
  }

  /** If a choice control asks a role/occupation question (e.g. "Are you a student or a teacher?"), match against saved jobTitle. */
  const ROLE_Q_RE = rx('role|occupation|profession|job|title|designation|status|student|teacher|educator|developer|engineer|work|employ\\w*|career|describes?');
  AFF.isRoleControl = function (ctrl) {
    if (!ctrl) return null;
    let qText = '';
    let opts = null;
    if (ctrl.kind === 'select' && !ctrl.el.multiple) {
      const lb = labelInfo(ctrl.el);
      qText = [lb.label, lb.nearby, ctrl.el.getAttribute('aria-label'), ctrl.el.name].filter(Boolean).join(' ');
      opts = Array.from(ctrl.el.options).filter((o) => !o.disabled && o.value !== '').map((o) => ({ text: o.textContent, value: o.value }));
    } else if ((ctrl.kind === 'radio' || ctrl.kind === 'pills') && ctrl.items && ctrl.items.length) {
      const q = groupQuestionInfo(ctrl.container, ctrl.items, ctrl.root);
      qText = [q.label, q.nearby, ctrl.name].filter(Boolean).join(' ');
      opts = ctrl.items.map((it) => ({ text: it.text, value: it.value || '' }));
    } else if (ctrl.kind === 'customselect' && ctrl.el) {
      const q = groupQuestionInfo(ctrl.el, [], ctrl.root);
      qText = [q.label, q.nearby, ctrl.el.getAttribute && ctrl.el.getAttribute('aria-label'), ctrl.el.getAttribute && ctrl.el.getAttribute('name')].filter(Boolean).join(' ');
      opts = collectStaticRoleOpts(ctrl.el);
      if (!opts.length) return null;
    } else {
      return null;
    }
    if (!ROLE_Q_RE.test(words(qText))) return null;
    return opts;
  };

  AFF.matchRoleOption = function (ctrl, jobTitleVal) {
    if (!jobTitleVal) return null;
    const opts = AFF.isRoleControl(ctrl);
    if (!opts) return null;
    const m = matchOptionItem(opts, jobTitleVal, 'jobTitle', false);
    if (!m || m.fuzzy) return null;
    return mk('jobTitle', 'unsure', 'matched Job title');
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = AFF;
  else root.AFF = AFF;
})(typeof self !== 'undefined' ? self : this);
