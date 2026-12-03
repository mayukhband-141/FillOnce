// Run: node test/classify.test.js
const AFF = require('../src/fields.js');
const STORE = require('../src/store.js');
let pass = 0, fail = 0;

function expect(parts, key, note) {
  const r = AFF.classifyParts(parts);
  const got = r ? r.key : null;
  if (got === key) pass++;
  else { fail++; console.log('FAIL', JSON.stringify(parts), '-> got', got, 'expected', key, note || ''); }
}
function check(cond, msg) {
  if (cond) pass++;
  else { fail++; console.log('FAIL', msg); }
}

// canonical, by label
expect({ label: 'First Name *' }, 'firstName');
expect({ label: 'Last name' }, 'lastName');
expect({ label: 'Surname' }, 'lastName');
expect({ label: 'Full Name' }, 'fullName');
expect({ label: 'Your name' }, 'fullName');
expect({ placeholder: 'Enter your name' }, 'fullName');
expect({ label: 'Name' }, 'fullName');
expect({ label: 'Email address' }, 'email');
expect({ label: 'E-mail ID' }, 'email');
expect({ placeholder: 'name@example.com' }, 'email');
expect({ label: 'Mobile Number' }, 'phone');
expect({ label: 'Phone' }, 'phone');
expect({ label: 'WhatsApp number' }, 'phone');
expect({ label: 'Date of Birth (DD/MM/YYYY)' }, 'dob');
expect({ label: 'DOB' }, 'dob');
expect({ label: 'Pincode' }, 'postal');
expect({ label: 'PIN Code' }, 'postal');
expect({ label: 'ZIP / Postal code' }, 'postal');
expect({ label: 'Address' }, 'address1');
expect({ label: 'Street address' }, 'address1');
expect({ label: 'Address Line 1' }, 'address1');
expect({ label: 'Address Line 2' }, 'address2');
expect({ label: 'City' }, 'city');
expect({ label: 'City / Town' }, 'city');
expect({ label: 'State' }, 'state');
expect({ label: 'Country' }, 'country');
expect({ label: 'Company name' }, 'company');
expect({ label: 'Organisation' }, 'company');
expect({ label: 'Designation' }, 'jobTitle');
expect({ label: 'Gender' }, 'gender');
expect({ label: 'LinkedIn profile URL' }, 'linkedin');
expect({ label: 'Website' }, 'website');
expect({ label: 'Username' }, 'username');

// canonical, by attribute / autocomplete / type
expect({ name: 'first_name' }, 'firstName');
expect({ name: 'firstName' }, 'firstName');
expect({ name: 'fname' }, 'firstName');
expect({ id: 'billing_address_1' }, 'address1');
expect({ name: 'ctl00$txtEmail' }, 'email');
expect({ name: 'postcode' }, 'postal');
expect({ autocomplete: 'given-name' }, 'firstName');
expect({ autocomplete: 'shipping postal-code' }, 'postal');
expect({ autocomplete: 'section-a billing address-level2' }, 'city');
expect({ type: 'email' }, 'email');
expect({ type: 'tel' }, 'phone');
expect({ label: 'Contact', name: 'phone' }, 'phone', '(vague label, specific attribute)');

// multilingual
expect({ label: 'মোবাইল' }, 'phone', 'bengali mobile');
expect({ label: 'ঠিকানা' }, 'address1', 'bengali address');
expect({ label: 'ईमेल' }, 'email', 'hindi email');

// qualified variants must NOT collapse onto the user's own details
expect({ label: "Father's Name", name: 'name' }, 'x:fathers-name');
expect({ label: 'Mother name' }, 'x:mother-name');
expect({ label: 'Company address' }, 'x:company-address');
expect({ label: 'Permanent Address' }, 'x:permanent-address');
expect({ label: 'Alternate mobile number' }, 'x:alternate-mobile-number');
expect({ label: 'Work email' }, 'x:work-email');
expect({ label: 'Emergency contact name' }, 'x:emergency-contact-name');
expect({ label: 'Place of birth' }, 'x:place-of-birth');
expect({ label: 'City of birth' }, 'x:city-of-birth');
expect({ label: 'Phone country code' }, 'x:phone-country-code');
expect({ label: 'IP address' }, 'x:ip-address');
expect({ label: 'Domain name' }, 'x:domain-name');
expect({ label: 'Name on card' }, null, 'card = hard block');

// never touch
expect({ type: 'password', label: 'Password' }, null);
expect({ label: 'Confirm password' }, null);
expect({ label: 'OTP' }, null);
expect({ name: 'cvv' }, null);
expect({ autocomplete: 'cc-number' }, null);
expect({ autocomplete: 'one-time-code' }, null);
expect({ label: 'Credit card number' }, null);

// manual-only sensitive
const aad = AFF.classifyParts({ label: 'Aadhaar Number' });
if (aad && aad.sensitive && aad.key === 'x:aadhaar-number') pass++; else { fail++; console.log('FAIL aadhaar', aad); }
const pan = AFF.classifyParts({ label: 'PAN' });
if (pan && pan.sensitive) pass++; else { fail++; console.log('FAIL pan', pan); }

// custom learning
expect({ label: 'Nationality' }, 'x:nationality');
expect({ label: 'Father’s Occupation' }, 'x:fathers-occupation');
expect({ label: 'Enter your answer', name: '' }, null);
expect({ label: 'Search' }, null);

// skip-list for junk custom values
const skipC = AFF.classifyParts({ label: 'Coupon code' });
if (skipC && AFF.skipCustom(skipC)) pass++; else { fail++; console.log('FAIL skipCustom', skipC); }

// value normalisation
const eq = (a, b, m) => { if (a === b) pass++; else { fail++; console.log('FAIL', m, '->', a, 'expected', b); } };
eq(AFF.parseDob('25/12/1990'), '1990-12-25', 'dob dd/mm');
eq(AFF.parseDob('12/25/1990'), '1990-12-25', 'dob mm/dd (unambiguous)');
eq(AFF.parseDob('03/04/1990'), '1990-04-03', 'dob ambiguous = dd/mm');
eq(AFF.parseDob('03/04/1990', true), '1990-03-04', 'dob ambiguous mdy');
eq(AFF.parseDob('1990-12-25'), '1990-12-25', 'dob iso');
eq(AFF.parseDob('31/02/1990'), '', 'dob invalid date');
eq(AFF.parseDob('25/12/1850'), '', 'dob too old');
eq(AFF.formatDob('1990-12-25', 'DD/MM/YYYY', 'text'), '25/12/1990', 'fmt dd/mm');
eq(AFF.formatDob('1990-12-25', 'MM-DD-YYYY', 'text'), '12-25-1990', 'fmt mm-dd');
eq(AFF.formatDob('1990-12-25', 'yyyy-mm-dd', 'text'), '1990-12-25', 'fmt iso');
eq(AFF.formatDob('1990-12-25', '', 'date'), '1990-12-25', 'fmt date input');
eq(AFF.formatPhone('+91 98765 43210', 10), '9876543210', 'phone maxlen 10');
eq(AFF.formatPhone('+91 98765 43210', -1), '+91 98765 43210', 'phone no maxlen');
eq(AFF.normalizeForStore({ key: 'email' }, 'nope'), '', 'bad email rejected');
eq(AFF.normalizeForStore({ key: 'email' }, 'a@b.co'), 'a@b.co', 'good email');
eq(AFF.normalizeForStore({ key: 'phone' }, '12'), '', 'short phone rejected');
eq(AFF.normalizeForStore({ key: 'postal' }, '700001'), '700001', 'pin ok');
eq(AFF.normalizeForStore({ key: 'city' }, 'Select city', { isSelect: true }), '', 'select placeholder rejected');

// bug fixes & new classifier edge cases
expect({ label: "Father's Date of Birth" }, 'x:fathers-date-of-birth');
expect({ label: 'Nominee DOB' }, 'x:nominee-dob');
expect({ label: 'লিঙ্গ' }, 'gender', 'bengali gender');
expect({ type: 'url', placeholder: 'https://example.com' }, 'website', 'url placeholder');
expect({ label: 'Company size' }, 'x:company-size');
expect({ label: 'Company website' }, 'x:company-website');
expect({ label: 'Address line 3' }, 'x:address-line-3');
expect({ label: 'Email 2' }, 'x:email-2');
expect({ label: 'Phone 2' }, 'x:phone-2');
eq(AFF.formatDob('1990-12-25', 'Date-of-birth DD/MM/YYYY', 'text'), '25/12/1990', 'dob hyphenated label ignores hyphen sep');
eq(AFF.formatDob('1990-12-25', 'DD.MM.YYYY', 'text'), '25.12.1990', 'dob dot sep');
eq(AFF.dobOrderFromHint('Date of Birth').order, '', 'dob text without hint is ambiguous');
eq(AFF.dobOrderFromHint('Date of Birth (DD/MM/YYYY)').order, 'dmy', 'dob text with hint is explicit');

// confidence classification
check(AFF.classifyParts({ label: 'First Name' }).confidence === 'high', 'explicit label is high');
check(AFF.classifyParts({ autocomplete: 'email' }).confidence === 'high', 'autocomplete is high');
check(AFF.classifyParts({ name: 'first_name' }).confidence === 'unsure', 'attribute-only is unsure');
check(AFF.classifyParts({ nearby: 'Your name', placeholder: 'Enter your name' }).confidence === 'high', 'corroborated nearby is high');
check(AFF.classifyParts({ nearby: 'City' }).confidence === 'unsure', 'uncorroborated nearby is unsure');

// custom normalization & cross-domain dedup
eq(AFF.customNorm("Father's Name"), AFF.customNorm('Father Name'), 'father name norm');
eq(AFF.customNorm("Father's Full Name"), AFF.customNorm('Name of Father'), 'father full / of norm');
eq(AFF.customNorm('Alternate mobile number'), AFF.customNorm('Secondary Phone No.'), 'alt phone norm');
eq(AFF.customNorm('Work email'), AFF.customNorm('Office Email Address'), 'work email norm');
eq(AFF.customNorm('Work email'), AFF.customNorm('Company Email ID'), 'company email id norm');
eq(AFF.customNorm('Aadhaar Number'), AFF.customNorm('Aadhar Card No.'), 'aadhaar norm');
check(AFF.customNorm("Father's Name") !== AFF.customNorm("Father's Occupation"), 'father name vs occupation distinct');
check(AFF.customNorm('Voter ID') !== AFF.customNorm('Tax ID'), 'voter id vs tax id distinct');
check(AFF.customNorm('Emergency Contact Name') !== AFF.customNorm('Emergency Contact Number'), 'emergency name vs number distinct');

// store custom dedup & provisional pending
const data = STORE.emptyData();
const settings = Object.assign({}, STORE.DEFAULT_SETTINGS);
const p = data.profiles[data.activeProfile];
const r1 = STORE.learnEntries(data, 'site-a.com', [
  { key: 'x:fathers-name', label: "Father's Name", value: 'Ashok Sen' },
  { key: 'phone', label: 'Phone / mobile', value: '9876543210' }
], settings, false, true);
check(r1.added.length === 2, 'initial learn added 2');
const r2 = STORE.learnEntries(data, 'site-b.com', [
  { key: 'x:father-name', label: 'Father Name', value: 'Ashok Sen' }
], settings, false, true);
check(r2.same === 1 && Object.keys(p.fields).length === 2, 'cross-domain custom deduped without duplicate key');
const aliases = STORE.resolveCustomAliases(p, 'site-c.com');
const sig = AFF.customNorm('x:name-of-father');
check(aliases[sig] && aliases[sig].value === 'Ashok Sen' && aliases[sig].key === 'x:fathers-name', 'alias resolves across domains');
const r3 = STORE.learnEntries(data, 'site-c.com', [
  { key: 'phone', label: 'Phone / mobile', value: '9999988888' }
], settings, false, true);
check(r3.changed.length === 1 && r3.changed[0].id && data.pending.length === 1, 'provisional change persisted to pending');

// checkbox safety & cross-type choice normalization
expect({ type: 'checkbox', label: 'I agree to the Terms and Conditions' }, null, 'terms checkbox blocked');
expect({ type: 'checkbox', label: 'Subscribe to email newsletter' }, null, 'newsletter checkbox blocked');
expect({ type: 'checkbox', label: 'Remember me' }, null, 'remember me blocked');
expect({ type: 'checkbox', label: 'Contact me by email' }, 'x:contact-me-by-email', 'checkbox never overwrites email');
expect({ type: 'checkbox', label: 'Willing to relocate' }, 'x:willing-to-relocate', 'valid boolean checkbox');
expect({ type: 'radio', label: 'Gender' }, 'gender', 'radio group gender');
expect({ type: 'checkgroup', label: 'Hobbies' }, 'x:hobbies', 'checkbox group hobbies');

eq(AFF.normalizeBool('Yes'), 'yes', 'bool yes');
eq(AFF.normalizeBool('True'), 'yes', 'bool true');
eq(AFF.normalizeBool('No'), 'no', 'bool no');
eq(AFF.normalizeBool('Maybe'), '', 'bool non-bool');
check(AFF.splitMulti('Sports, Reading; Music').join('|') === 'Sports|Reading|Music', 'splitMulti');

const ynOpts = [{ text: 'Yes', value: 'y' }, { text: 'No', value: 'n' }];
const mBool = AFF.matchOptionItem(ynOpts, 'true', 'x:willing-to-relocate');
check(mBool && mBool.idx === 0 && mBool.fuzzy === true, 'true matches Yes radio/select (unsure)');
const mBoolExact = AFF.matchOptionItem(ynOpts, 'Yes', 'x:willing-to-relocate');
check(mBoolExact && mBoolExact.idx === 0 && mBoolExact.fuzzy === false, 'Yes matches Yes confidently');

const gOpts = [{ text: 'M', value: '1' }, { text: 'F', value: '2' }, { text: 'Other', value: '3' }];
const mg = AFF.matchOptionItem(gOpts, 'Male', 'gender');
check(mg && mg.idx === 0 && mg.fuzzy === false, 'Male matches M option');
const mg2 = AFF.matchOptionItem([{ text: 'Female', value: 'on' }, { text: 'Male', value: 'on' }], 'M', 'gender');
check(mg2 && mg2.idx === 1, 'M matches Male radio even when value=on');

const stateOpts = [{ text: 'New Delhi (NCT)', value: 'DL' }, { text: 'Maharashtra', value: 'MH' }];
const ms = AFF.matchOptionItem(stateOpts, 'Delhi', 'state');
check(ms && ms.idx === 0 && ms.fuzzy === true, 'partial state match flagged fuzzy');

eq(AFF.normalizeForStore({ key: 'x:relocate', custom: true }, 'true', { isCheckbox: true }), 'Yes', 'checkbox normalized to Yes');
check(AFF.normalizeForStore({ key: 'x:hobbies', custom: true }, 'Photography, Traveling, Reading, Cooking, Cycling, Swimming, Painting, Writing, Music', { isGroup: true }).length > 80, 'group value allows >80 chars');

// junk UI / search boxes & conversational survey questions blocked from custom learning
expect({ label: 'Your role' }, 'jobTitle', 'your role is jobTitle');
expect({ label: 'What is your role?' }, 'jobTitle', 'what is your role is jobTitle');
const findBranch = AFF.classifyParts({ placeholder: 'Find a branch...' });
check(findBranch && AFF.skipCustom(findBranch), 'Find a branch is skipped');
const stuTeach = AFF.classifyParts({ type: 'radio', label: 'Are you a student or a teacher?' });
check(stuTeach && AFF.skipCustom(stuTeach), 'Are you a student or a teacher? is skipped');
const hearAbout = AFF.classifyParts({ label: 'How did you hear about us?' });
check(hearAbout && AFF.skipCustom(hearAbout), 'How did you hear about us? is skipped');
const reloc = AFF.classifyParts({ type: 'checkbox', label: 'Are you willing to relocate?' });
check(reloc && reloc.key === 'x:willing-to-relocate' && !AFF.skipCustom(reloc), 'Are you willing to relocate? stays learnable');

// role choice matching against jobTitle
const mockRoleRadio = {
  kind: 'radio',
  name: 'role_type',
  container: { getAttribute: (k) => (k === 'aria-label' ? 'Are you a student or a teacher?' : null) },
  items: [{ text: 'Student', value: 'student' }, { text: 'Teacher', value: 'teacher' }],
  root: null
};
const matchedRole = AFF.matchRoleOption(mockRoleRadio, 'Student');
check(matchedRole && matchedRole.key === 'jobTitle' && matchedRole.confidence === 'unsure', 'role question matches saved jobTitle');
check(!AFF.matchRoleOption(mockRoleRadio, 'Software Engineer'), 'unrelated jobTitle does not force role match');

// canonical aliases & value deduplication (no duplicate Student Name / Institute name / Full name pollution)
expect({ label: 'Student Name' }, 'fullName', 'Student Name -> fullName');
expect({ label: 'Name of Student' }, 'fullName', 'Name of Student -> fullName');
expect({ label: 'Employee Name' }, 'fullName', 'Employee Name -> fullName');
expect({ label: 'Institute name' }, 'college', 'Institute name -> college');
expect({ label: 'College name' }, 'college', 'College name -> college');
expect({ label: 'University' }, 'college', 'University -> college');
expect({ label: 'Roll Number' }, 'rollNumber', 'Roll Number -> rollNumber');
expect({ label: 'Level Or Course Or Programme' }, 'course', 'Level Or Course Or Programme -> course');
expect({ label: 'Institute branch' }, 'department', 'Institute branch -> department');
expect({ label: 'Bank branch' }, 'x:bank-branch', 'Bank branch does not match department');
expect({ label: 'Passing year' }, 'graduationYear', 'Passing year -> graduationYear');
expect({ label: 'Beneficiary Name' }, 'x:beneficiary-name', 'Beneficiary Name never fills own fullName');
expect({ label: 'Recipient Name' }, 'fullName', 'Recipient Name on standard shipping form');
check(AFF.classifyParts({ label: 'Recipient Name' }, { category: 'banking' }) === null, 'Recipient Name blocked on banking form');

const dDup = STORE.emptyData();
const pDup = dDup.profiles[dDup.activeProfile];
STORE.setField(pDup, 'firstName', 'First name', 'Mayukh');
STORE.setField(pDup, 'lastName', 'Last name', 'Bandyopadhyay');
STORE.setField(pDup, 'college', 'College / institute', 'Ramakrishna Mission Vidyamandira');
STORE.setField(pDup, 'jobTitle', 'Job title', 'Student');
const rDup = STORE.learnEntries(dDup, 'college.edu', [
  { key: 'fullName', label: 'Full name', value: 'Mayukh Bandyopadhyay' },
  { key: 'x:scholar-moniker', label: 'Scholar Moniker', value: 'Mayukh Bandyopadhyay' },
  { key: 'x:campus-org', label: 'Campus Org', value: 'Ramakrishna Mission Vidyamandira' },
  { key: 'x:fathers-city', label: "Father's City", value: 'Kolkata' },
  { key: 'x:scholarship-id', label: 'Scholarship ID', value: 'SC-254' }
], settings, false, true);
check(!pDup.fields.fullName, 'fullName not duplicated when firstName + lastName match');
check(!pDup.fields['x:scholar-moniker'] && !pDup.fields['x:campus-org'], 'unqualified value-duplicate custom fields skipped');
check(pDup.fields['x:fathers-city'] && pDup.fields['x:scholarship-id'], 'qualified and distinct custom fields kept');
check(rDup.added.length === 2 && rDup.same === 3, 'dup counts accurate');

// legacy vault cleanup migration
const dMig = STORE.emptyData();
const pMig = dMig.profiles[dMig.activeProfile];
STORE.setField(pMig, 'firstName', 'First name', 'Mayukh');
STORE.setField(pMig, 'lastName', 'Last name', 'Bandyopadhyay');
STORE.setField(pMig, 'fullName', 'Full name', 'Mayukh Bandyopadhyay');
STORE.setField(pMig, 'jobTitle', 'Job title', 'Student');
STORE.setField(pMig, 'x:find-branch', 'Find a branch', 'fix');
STORE.setField(pMig, 'x:you-student-or-teacher', 'Are you a student or a teacher?', 'Student');
STORE.setField(pMig, 'x:student-name', 'Student Name', 'Mayukh Bandyopadhyay');
STORE.setField(pMig, 'x:institute-name', 'Institute name', 'Ramakrishna Mission Vidyamandira');
STORE.setField(pMig, 'x:level-or-course-or-programme', 'Level Or Course Or Programme', 'UG 2');
STORE.setField(pMig, 'x:roll-number', 'Roll Number', '254');
STORE.setField(pMig, 'x:fathers-name', "Father's Name", 'shantiram bandyopadhyay');
const didClean = STORE.cleanupVault(dMig);
check(didClean, 'cleanupVault ran');
check(!pMig.fields['x:find-branch'] && !pMig.fields['x:you-student-or-teacher'] && !pMig.fields['x:student-name'] && !pMig.fields.fullName, 'junk and duplicate name keys cleaned');
check(pMig.fields.college && pMig.fields.college.value === 'Ramakrishna Mission Vidyamandira' && !pMig.fields['x:institute-name'], 'institute-name promoted to college');
check(pMig.fields.course && pMig.fields.course.value === 'UG 2' && pMig.fields.rollNumber && pMig.fields.rollNumber.value === '254', 'course & rollNumber promoted');
check(pMig.fields['x:fathers-name'], 'real custom fields preserved');

// page context detection, split DOB/phone, and site rules
const bankCtx = AFF.detectContextFromParts('netbanking.hdfc.com', 'Funds Transfer', [{ label: 'IFSC Code' }, { label: 'Recipient Name' }]);
check(bankCtx.category === 'banking' && bankCtx.strict && bankCtx.skipAutoLearn, 'banking page triggers strict mode');
const appCtx = AFF.detectContextFromParts('github.com', 'Repo', [{ placeholder: 'Find a branch...' }]);
check(appCtx.category === 'app' && appCtx.skipAutoLearn, 'github branch bar detected as app');
const eduCtx = AFF.detectContextFromParts('portal.rkmv.ac.in', 'Registration', [{ label: 'Student Name' }, { label: 'Roll Number' }]);
check(eduCtx.category === 'college' && !eduCtx.strict && !eduCtx.skipAutoLearn, 'college portal detected');

STORE.setField(pMig, 'dob', 'Date of birth', '1990-12-25');
const resMig = STORE.resolveAll(pMig, 'example.com');
eq(resMig.dobDay, '25', 'split dobDay derived');
eq(resMig.dobMonth, '12', 'split dobMonth derived');
eq(resMig.dobYear, '1990', 'split dobYear derived');
const mMon = AFF.matchOptionItem([{ text: 'January', value: '1' }, { text: 'December', value: '12' }], '12', 'dobMonth');
check(mMon && mMon.idx === 1, 'dobMonth 12 matches December');
eq(AFF.derivePhoneCode('+91 98765 43210', ''), '+91', 'phone code from phone');
eq(AFF.derivePhoneCode('9876543210', 'India'), '+91', 'phone code from country');

// site rules & wildcard profile binding & ignored fields
const colId = 'p_college';
dMig.profiles[colId] = { name: 'College', fields: { email: { value: 'student@college.edu', label: 'Email', updated: 1 } }, sites: {} };
const ruleSettings = Object.assign({}, STORE.DEFAULT_SETTINGS, {
  siteRules: { '*.ac.in': { mode: 'focus', profileId: colId }, 'hdfcbank.com': { mode: 'strict', profileId: '' } },
  ignoredFields: ['x:promo-code']
});
check(STORE.matchSiteRule(ruleSettings, 'portal.rkmv.ac.in').profileId === colId, 'wildcard *.ac.in binds College profile');
check(STORE.profileForHost(dMig, ruleSettings, 'portal.rkmv.ac.in').name === 'College', 'profileForHost returns bound profile');
check(STORE.matchSiteRule(ruleSettings, 'netbanking.hdfcbank.com').mode === 'strict', 'subdomain matches strict rule');
const rIgn = STORE.learnEntries(dMig, 'shop.com', [{ key: 'x:promo-code', label: 'Promo Code', value: 'SAVE10' }], ruleSettings, false, false);
check(rIgn.added.length === 0 && !dMig.profiles[dMig.activeProfile].fields['x:promo-code'], 'ignoredFields skipped on learn');

// scholarship portal with account/IFSC + "Payment" in title stays 'college', while actual transfer/card form stays 'banking'
const schCtx = AFF.detectContextFromParts('scholarships.gov.in', 'Scholarship Fee Payment & Registration', [
  { label: 'Student Name' }, { label: 'Roll Number' }, { label: 'Course' }, { label: 'Account Number' }, { label: 'IFSC' }
]);
check(schCtx.category === 'college' && !schCtx.strict, 'college scholarship form not locked as banking');
const payCtx = AFF.detectContextFromParts('shop.example.com', 'Order', [{ label: 'Card Number' }, { label: 'CVV' }]);
check(payCtx.category === 'banking' && payCtx.strict, 'card checkout triggers strict banking');
const xferCtx = AFF.detectContextFromParts('bank.example.com', 'Transfer', [{ label: 'Account Number' }, { label: 'IFSC' }]);
check(xferCtx.category === 'banking' && xferCtx.strict, 'account + IFSC transfer triggers strict banking');
eq(AFF.monthNumber('December'), '12', 'monthNumber December');
eq(AFF.monthNumber('Jan'), '1', 'monthNumber Jan');
eq(AFF.monthNumber('04'), '4', 'monthNumber 04');

// need-to-know filtering, trusted sites & anti-honeypot checks
STORE.setField(pMig, 'email', 'Email', 'mayukh@example.com');
STORE.setField(pMig, 'phone', 'Phone', '+91 98765 43210');
const minPay = STORE.selectFillPayload(pMig, 'random.com', ruleSettings, { keys: ['email'], norms: [] });
check(minPay.values.email === 'mayukh@example.com' && Object.keys(minPay.values).length === 1 && Object.keys(minPay.aliases).length === 0, 'need-to-know sends only requested keys');
const codePay = STORE.selectFillPayload(pMig, 'random.com', ruleSettings, { keys: ['x:phone-country-code'], norms: [] });
check(codePay.values['x:phone-country-code'] === '+91' && !codePay.values.phone, 'phone-country-code derived without exposing full phone');
const roleHit = STORE.selectFillPayload(pMig, 'random.com', ruleSettings, { keys: [], norms: [], roleOpts: [[{ text: 'Student', value: 's' }, { text: 'Teacher', value: 't' }]] });
check(roleHit.roleMatched && roleHit.values.jobTitle === 'Student', 'jobTitle sent only when role options match');
const roleMiss = STORE.selectFillPayload(pMig, 'random.com', ruleSettings, { keys: [], norms: [], roleOpts: [[{ text: 'Admin', value: 'a' }, { text: 'Viewer', value: 'v' }]] });
check(!roleMiss.roleMatched && !roleMiss.values.jobTitle, 'jobTitle withheld when role options do not match');

const trustSet = Object.assign({}, STORE.DEFAULT_SETTINGS, { trustedSites: ['example.com'] });
check(STORE.siteTrusted(trustSet, 'sub.example.com') && !STORE.siteTrusted(trustSet, 'evil.com'), 'siteTrusted checks host & subdomains');

check(AFF.styleHidden({ visibility: 'visible', display: 'block', opacity: '0.01' }), 'opacity 0.01 rejected');
check(AFF.styleHidden({ visibility: 'visible', display: 'block', opacity: '1', clipPath: 'inset(100%)' }), 'clipPath inset(100%) rejected');
check(AFF.styleHidden({ visibility: 'visible', display: 'block', opacity: '1', transform: 'scale(0)' }), 'transform scale(0) rejected');
check(!AFF.styleHidden({ visibility: 'visible', display: 'block', opacity: '1' }), 'normal visible style allowed');

globalThis.getComputedStyle = (n) => n._cs;
const clipParent = { tagName: 'DIV', _cs: { visibility: 'visible', display: 'block', opacity: '1', overflow: 'hidden' }, getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }), parentElement: null };
const hiddenInWrapper = { isConnected: true, _cs: { visibility: 'visible', display: 'block', opacity: '1' }, getBoundingClientRect: () => ({ left: 10, top: 10, right: 210, bottom: 40, width: 200, height: 30 }), parentElement: clipParent };
check(!AFF.visible(hiddenInWrapper), '0x0 overflow:hidden wrapper honeypot rejected');
const okParent = { tagName: 'DIV', _cs: { visibility: 'visible', display: 'block', opacity: '1', overflow: 'visible' }, getBoundingClientRect: () => ({ left: 0, top: 0, right: 400, bottom: 100, width: 400, height: 100 }), parentElement: null };
const visibleIn = { isConnected: true, _cs: { visibility: 'visible', display: 'block', opacity: '1' }, getBoundingClientRect: () => ({ left: 10, top: 10, right: 210, bottom: 40, width: 200, height: 30 }), parentElement: okParent };
check(AFF.visible(visibleIn), 'normal visible input passes visible()');
delete globalThis.getComputedStyle;

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
