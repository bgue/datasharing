// Official open-data sources, normalised to one shape:
// { id, name, company, address, city, state, zip, area, kind, stage, date (YYYY-MM-DD), source }

const DAY = 864e5;
export const iso = t => new Date(t).toISOString().slice(0, 10);
const clean = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const title = s => clean(s).toLowerCase().replace(/(^|[\s-])\p{L}/gu, c => c.toUpperCase());
const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const url = (host, id, q) => `https://${host}/resource/${id}.json?` + new URLSearchParams(Object.entries(q).map(([k, v]) => ['$' + k, v]));

export const SOURCES = [
  {
    key: 'TX', label: 'Texas Alcoholic Beverage Commission, pending applications',
    url: () => url('data.texas.gov', 'mxm5-tdpj', { limit: 10000, order: 'submission_date DESC' }),
    parse: texas,
  },
  {
    key: 'NY', label: 'New York State Liquor Authority, pending licenses',
    url: () => url('data.ny.gov', 'f8i8-k2gm', { limit: 20000, order: 'received_date DESC' }),
    parse: newYork,
  },
  {
    key: 'IL', label: 'City of Chicago, new business licenses',
    url: now => url('data.cityofchicago.org', 'r5kz-chrr', { limit: 10000, order: 'date_issued DESC', where: `application_type='ISSUE' AND license_description='Retail Food Establishment' AND date_issued>'${iso(now - 180 * DAY)}'` }),
    parse: chicago,
  },
];

// MB, BG, BE and N are the Texas permits for drinking on the premises. FB (food certificate) and
// LH (late hours) are add-ons filed beside them, so one venue is often several rows.
function texas(rows) {
  const venues = new Map();
  for (const r of rows) {
    const key = clean(r.owner).toLowerCase() + '|' + clean(r.address).toLowerCase();
    if (!venues.has(key)) venues.set(key, []);
    venues.get(key).push(r);
  }
  const out = [];
  for (const g of venues.values()) {
    const types = new Set(g.map(r => r.license_type));
    const r = g.find(x => ['MB', 'BG', 'BE', 'N'].includes(x.license_type));
    if (!r) continue;
    out.push({
      id: 'TX-' + r.application_id, name: clean(r.trade_name) || clean(r.owner), company: clean(r.owner),
      address: [clean(r.address), clean(r.address_2)].filter(Boolean).join(', '), city: title(r.city), state: 'TX', zip: clean(r.zip).slice(0, 5),
      kind: types.has('N') ? 'Private club' : types.has('FB') ? 'Restaurant' : types.has('LH') ? 'Bar, late hours' : 'Restaurant or bar',
      stage: /review/i.test(r.applicationstatus) ? 'In review' : 'Application received', date: clean(r.submission_date).slice(0, 10),
    });
  }
  return out;
}

const BOROUGH = { Kings: 'Brooklyn', 'New York': 'Manhattan', Queens: 'Queens', Bronx: 'Bronx', Richmond: 'Staten Island' };
const NY_STAGE = { IntakeComplete: 'Application received', 'Under Review': 'In review', 'Conditionally Approved': 'Conditionally approved' };
function newYork(rows) {
  return rows.filter(r => /restaurant|food & beverage|tavern|\bbar\b|hotel|night|cabaret|club/i.test(r.description || '') && NY_STAGE[r.status]).map(r => ({
    id: 'NY-' + r.application_id, name: clean(r.dba) || clean(r.legalname), company: clean(r.legalname),
    address: clean(r.actual_address_of_premises), city: BOROUGH[r.premises_county] || title(r.city), state: 'NY', zip: clean(r.zip_code).slice(0, 5),
    kind: r.description === 'Food & Beverage Business' ? 'Restaurant or bar' : clean(r.description), stage: NY_STAGE[r.status], date: clean(r.received_date).slice(0, 10),
  }));
}

function chicago(rows) {
  return rows.filter(r => /dining on premises|preparation of food/i.test(r.business_activity || '') && r.city === 'CHICAGO').map(r => ({
    id: 'IL-' + r.id, name: clean(r.doing_business_as_name) || clean(r.legal_name), company: clean(r.legal_name),
    address: clean(r.address), city: 'Chicago', state: 'IL', zip: clean(r.zip_code).slice(0, 5),
    kind: /with seating/i.test(r.business_activity) ? 'Restaurant' : 'Food business', stage: 'License issued', date: clean(r.date_issued).slice(0, 10),
  }));
}

export function normalise(key, rows, now = Date.now()) {
  const seen = new Set();
  return SOURCES.find(s => s.key === key).parse(rows)
    .filter(r => r.name && r.address && r.city && /^\d{4}-\d\d-\d\d$/.test(r.date) && r.date <= iso(now + DAY) && r.date > iso(now - 180 * DAY))
    .filter(r => { const k = (r.company + r.address).toLowerCase(); return seen.has(k) ? false : seen.add(k); })
    .map(r => ({ ...r, area: slug(`${r.city}-${r.state}`) }));
}

const COMPANY = /\b(inc|llc|l\.l\.c|ltd|corp|corporation|company|co|lp|llp|restaurant|bar|grill|cafe|kitchen|hotel|club|pizza|tavern|market|foods?|group|hospitality|enterprises?)\b/i;
// Free pages are indexed by search engines, so an applicant filing under a personal name is not named there.
export const publicName = r => (r.name !== r.company || COMPANY.test(r.name) ? r.name : 'Individual applicant');

export function toCSV(rows) {
  const q = v => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
  const cols = ['date', 'name', 'company', 'kind', 'stage', 'address', 'city', 'state', 'zip', 'id'];
  return [cols, ...rows.map(r => cols.map(c => r[c]))].map(l => l.map(q).join(',')).join('\r\n');
}
