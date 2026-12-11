const day = 86400000;
const serial = date => Date.parse(date + 'T00:00:00Z') / day;

export function topicsFor(catalog, choice) {
  if (choice === 'all-topics') return catalog;
  if (choice === 'alcohol_menu' || choice === 'cannabis') {
    return catalog.filter(row => row.family === choice);
  }
  return catalog.filter(row => row.topic === choice);
}

function intervals(value) {
  return value.split(';').filter(Boolean).map(period => period.trim().split('/').map(serial));
}

function merge(ranges) {
  const result = [];
  for (const range of ranges.sort((a,b) => a[0] - b[0])) {
    const last = result.at(-1);
    if (last && range[0] <= last[1] + 1) {
      last[1] = Math.max(last[1], range[1]);
    } else {
      result.push(range.slice());
    }
  }
  return result;
}

export function coverageFor(rows, topics, start, end) {
  const lo = serial(start);
  const hi = serial(end);
  let some = 0;
  let full = 0;
  for (const topic of topics) {
    const row = rows.get(topic.topic);
    if (!row?.observed_start || !row?.observed_end) continue;
    const a = Math.max(lo, serial(topic.published_start), serial(row.observed_start));
    const b = Math.min(hi, serial(topic.published_end), serial(row.observed_end));
    if (a > b) continue;
    const blocked = merge([...intervals(row.gap_periods), ...intervals(row.ambiguous_periods)]
      .map(([x,y]) => [Math.max(a,x), Math.min(b,y)]).filter(([x,y]) => x <= y));
    const missing = blocked.reduce((sum,[x,y]) => sum + y - x + 1, 0);
    if (missing < b - a + 1) some++;
    if (a === lo && b === hi && !missing && !row.invalid_source_records) full++;
  }
  const status = !some ? 'none' : full === topics.length ? 'full' : 'partial';
  return {status, some, full};
}

export function buildView(snapshot, filters, selected) {
  const topics = topicsFor(snapshot.catalog, filters.topic);
  const topicIds = new Set(topics.map(row => row.topic));
  const national = snapshot.changes.filter(row => topicIds.has(row.topic) &&
    filters.start <= row.effective_date && row.effective_date <= filters.end);
  const counts = new Map();
  for (const row of national) counts.set(row.fips, (counts.get(row.fips) ?? 0) + 1);
  const byState = new Map();
  for (const row of snapshot.coverage) {
    if (!byState.has(row.fips)) byState.set(row.fips, new Map());
    byState.get(row.fips).set(row.topic, row);
  }
  const state = new Map(snapshot.geometry.map(({id}) => [
    id, {count: counts.get(id) ?? 0, ...coverageFor(byState.get(id) ?? new Map(), topics, filters.start, filters.end)}
  ]));
  const records = national.filter(row => !selected.size || selected.has(row.fips))
    .sort((a,b) => b.effective_date.localeCompare(a.effective_date) ||
      a.jurisdiction.localeCompare(b.jurisdiction) || a.topic.localeCompare(b.topic));
  return {records, national, nationalTotal: national.length, state, topicCount: topics.length};
}

export function buildBillView(changes, legislation, selected) {
  const key = row => [row.fips, row.topic, row.effective_date].join('|');
  const nationalKeys = new Set(changes.national.map(key));
  const national = legislation.flatMap(instrument => {
    const links = instrument.links.filter(link => nationalKeys.has(key({...link, fips: instrument.fips})));
    return links.length ? [{...instrument, links}] : [];
  });
  const records = national.filter(row => !selected.size || selected.has(row.fips));
  const linkedKeys = new Set(records.flatMap(instrument =>
    instrument.links.map(link => key({...link, fips: instrument.fips}))));
  const counts = new Map();
  for (const instrument of national) counts.set(instrument.fips, (counts.get(instrument.fips) ?? 0) + 1);
  const states = new Map([...changes.state].map(([fips]) =>
    [fips, {count: counts.get(fips) ?? 0, status: counts.has(fips) ? 'partial' : 'none'}]));
  return {records, nationalTotal: national.length, state: states,
    unlinked: changes.records.filter(row => !linkedKeys.has(key(row))).length};
}

export function csvText(columns, rows) {
  const quote = value => '"' + String(value ?? '').replaceAll('"','""') + '"';
  return [columns.map(quote).join(','), ...rows.map(row => columns.map(column => quote(row[column])).join(','))]
    .join('\r\n') + '\r\n';
}
