import { buildBillView, buildView, csvText } from './model.mjs';
import { legislation } from './legislation.mjs';

const $ = id => document.getElementById(id);
const ns = 'http://www.w3.org/2000/svg';
const count = new Intl.NumberFormat('en-US');
const coverageLabels = { full: 'Covered', partial: 'Partial coverage', none: 'No usable coverage' };
const billCoverageLabels = { partial: 'Pilot links only', none: 'No verified links' };
const band = n => n >= 20 ? 4 : n >= 10 ? 3 : n >= 5 ? 2 : n >= 1 ? 1 : 0;
const formatCount = n => count.format(n);
const libraryUrl = 'https://www.zotero.org/groups/6797503/alcohol_policy/library';
const humanDate = value => new Date(value + 'T00:00:00Z')
  .toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });

function el(tag, attributes = {}, value = '') {
  const node = document.createElement(tag);
  for (const [key, content] of Object.entries(attributes)) node.setAttribute(key, content);
  if (value) node.textContent = value;
  return node;
}

function svg(tag, attributes = {}) {
  const node = document.createElementNS(ns, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}

function populateTopics(catalog) {
  const selector = $('topic');
  for (const [value, name] of [['alcohol_menu', 'All alcohol topics'],
    ['cannabis', 'All cannabis topics'], ['all-topics', 'All APIS topics']]) {
    selector.add(new Option(name, value));
  }
  const groups = new Map();
  for (const row of catalog) {
    if (!groups.has(row.category)) {
      const group = el('optgroup', {label: row.category});
      groups.set(row.category, group);
      selector.append(group);
    }
    groups.get(row.category).append(new Option(row.label, row.topic));
  }
}

function drawMap(geometry, onSelect, tooltip) {
  const map = $('map');
  map.setAttribute('aria-hidden', 'true');
  const nodes = new Map();
  const dc = svg('g', {class: 'dc-label', 'data-state': '11'});
  dc.append(svg('path', {d: 'M829,269 L894,312 L921,312', class: 'dc-line'}));
  dc.append(svg('rect', {x: 915, y: 295, width: 49, height: 34, rx: 6}));
  const label = svg('text', {x: 939.5, y: 317, 'text-anchor': 'middle'});
  label.textContent = 'DC';
  dc.append(label);
  for (const state of geometry) {
    const path = svg('path', {d: state.path, class: 'state', 'data-state': state.id, 'fill-rule':'evenodd'});
    nodes.set(state.id, path);
    map.append(path);
  }
  map.append(dc);
  map.addEventListener('click', event => {
    const state = event.target.closest('[data-state]')?.dataset.state;
    if (state) {
      onSelect(state);
      tooltip.hidden = true;
    }
  });
  return {nodes, dc};
}

function addDetails(row, topic) {
  const container = el('div', {class: 'record-detail'});
  if (row.changed_fields) {
    const comparison = el('dl', {class: 'comparison'});
    for (const [label, value] of [['Changed fields', row.changed_fields],
      ['Before', row.before], ['After', row.after]]) {
      comparison.append(el('dt', {}, label), el('dd', {}, value || 'No value supplied'));
    }
    container.append(comparison);
  } else {
    container.append(el('p', {}, 'APIS lists this effective date in its change query. Before-and-after values are unavailable in the interval export.'));
  }
  const links = el('p', {class:'source-links'});
  if (topic.source_url) links.append(el('a', {href: topic.source_url}, 'APIS topic and definitions'));
  if (row.query_url) links.append(el('a', {href: row.query_url}, 'APIS change query'));
  if (row.source_file) {
    links.append(el('span', {}, 'Source records ' + row.before_records + ' to ' + row.after_records +
      ' in ' + row.source_archive));
  }
  container.append(links);
  return container;
}

async function main() {
  const response = await fetch('./data/snapshot.json');
  if (!response.ok) throw new Error('Snapshot unavailable.');
  const snapshot = await response.json();
  const research = await fetch('./data/research.json')
    .then(result => result.ok ? result.json() : {items: []})
    .then(result => Array.isArray(result.items) ? result.items : [])
    .catch(() => []);
  const catalog = new Map(snapshot.catalog.map(row => [row.topic, row]));
  const repeatedLabels = new Set(snapshot.catalog.filter(row =>
    snapshot.catalog.some(other => other !== row && other.label === row.label)).map(row => row.label));
  const states = snapshot.geometry.slice().sort((a,b) => a.name.localeCompare(b.name));
  const stateById = new Map(states.map(row => [row.id, row]));
  const selected = new Set();
  const tooltip = $('map-tooltip');
  const inputs = new Map();
  const page = 30;
  let limit = page;
  let current;
  let bills = false;

  function renderResearch(section, matches) {
    section.replaceChildren(el('h4', {}, 'Related research'));
    const citations = research.filter(matches);
    if (citations.length) {
      const list = el('ul');
      for (const citation of citations) {
        const item = el('li');
        item.append(el('a', {href:citation.url}, citation.title));
        const byline = [...citation.authors, citation.year].filter(Boolean).join(', ');
        if (byline) item.append(' · ' + byline);
        list.append(item);
      }
      section.append(list);
    } else {
      section.append(el('p', {}, 'There are no approved citations for this view.'));
    }
    section.append(el('a', {href:libraryUrl}, 'Browse the Alcohol Policy Zotero library'));
  }

  populateTopics(snapshot.catalog);
  const map = drawMap(states, id => {
    if (selected.has(id)) selected.delete(id);
    else selected.add(id);
    refresh();
  }, tooltip);

  for (const state of states) {
    const option = el('label', {class:'state-option'});
    const checkbox = el('input', {type:'checkbox', value:state.id, 'aria-label':state.name});
    const label = el('span', {}, state.name);
    const info = el('small');
    info.id = 'coverage-' + state.id;
    checkbox.setAttribute('aria-describedby', info.id);
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) selected.add(state.id);
      else selected.delete(state.id);
      refresh();
    });
    option.append(checkbox, label, info);
    $('state-options').append(option);
    inputs.set(state.id, {checkbox, info});
  }

  $('map').addEventListener('pointermove', event => {
    const id = event.target.closest('[data-state]')?.dataset.state;
    if (!id || !current || event.pointerType === 'touch') {
      tooltip.hidden = true;
      return;
    }
    const info = current.state.get(id);
    tooltip.replaceChildren(el('strong', {}, stateById.get(id).name), el('span', {}, mapStatus(info)));
    tooltip.hidden = false;
    const bounds = $('map-wrap').getBoundingClientRect();
    tooltip.style.left = Math.max(0, Math.min(event.clientX - bounds.left + 12, bounds.width - tooltip.offsetWidth)) + 'px';
    tooltip.style.top = Math.max(0, Math.min(event.clientY - bounds.top + 14, bounds.height - tooltip.offsetHeight)) + 'px';
  });
  $('map').addEventListener('pointerleave', () => { tooltip.hidden = true; });

  function mapStatus(info) {
    if (bills) {
      if (!info.count) return billCoverageLabels.none;
      return formatCount(info.count) + ' verified · ' + billCoverageLabels[info.status];
    }
    return formatCount(info.count) + (info.count === 1 ? ' recorded change' : ' recorded changes') +
      ' · ' + coverageLabels[info.status];
  }

  function renderBills() {
    const cards = current.records.map(record => {
      const card = el('article', {class:'bill-card'});
      const heading = el('h3');
      heading.append(el('a', {href:record.official_text}, record.title));
      const timeline = el('ol', {class:'bill-timeline', 'aria-label':'Legislative timeline'});
      for (const step of record.milestones) {
        const item = el('li');
        item.append(el('time', {datetime:step.date}, humanDate(step.date)), el('span', {}, step.label));
        timeline.append(item);
      }
      const links = el('ul', {class:'bill-links'});
      for (const link of record.links) {
        const item = el('li');
        item.append(el('strong', {}, catalog.get(link.topic).label),
          el('span', {}, ' · APIS date ' + humanDate(link.effective_date) + ' · '),
          el('a', {href:link.url}, link.citation));
        links.append(item);
      }
      card.append(el('p', {class:'bill-type'}, record.type), heading, timeline,
        el('a', {href:record.timeline_source}, 'Timeline source'),
        el('h4', {}, 'Linked policy changes'), links);
      const related = el('section', {class:'record-detail'});
      renderResearch(related, citation => citation.laws.includes(record.id));
      card.append(related);
      return card;
    });
    $('bill-results').replaceChildren(...cards);
    $('bill-results').hidden = !cards.length;
    $('table-wrap').hidden = true;
    $('more').hidden = true;
  }

  function renderRecords() {
    if (bills) {
      renderBills();
      return;
    }
    $('bill-results').hidden = true;
    const items = document.createDocumentFragment();
    for (const [index, row] of current.records.slice(0,limit).entries()) {
      const topic = catalog.get(row.topic);
      const entry = el('tr', {class:'entry'});
      const date = el('td', {class:'event-date'});
      date.append(el('time', {datetime:row.effective_date}, humanDate(row.effective_date)));
      const jurisdiction = el('td', {class:'event-state'}, row.jurisdiction);
      const topicCell = el('td', {class:'event-topic'});
      const more = el('button', {class:'record-button', type:'button', 'aria-expanded':'false',
        'aria-controls':'record-' + index}, topic.label);
      topicCell.append(more);
      if (repeatedLabels.has(topic.label)) topicCell.append(el('small', {class:'topic-category'}, topic.category));
      entry.append(date, jurisdiction, topicCell);
      const detail = el('tr', {id:'record-' + index, class:'detail-row', hidden:''});
      const detailCell = el('td', {colspan:'3'});
      detail.append(detailCell);
      more.addEventListener('click', () => {
        detail.hidden = !detail.hidden;
        more.setAttribute('aria-expanded', String(!detail.hidden));
        if (!detail.hidden && !detailCell.firstChild) detailCell.append(addDetails(row, topic));
      });
      items.append(entry, detail);
    }
    $('record-rows').replaceChildren(items);
    $('table-wrap').hidden = current.records.length === 0;
    $('more').hidden = limit >= current.records.length;
    $('more').textContent = 'Show ' + Math.min(page, Math.max(0, current.records.length - limit)) + ' more records';
  }

  function refresh() {
    const start = $('start');
    const end = $('end');
    const error = $('filter-error');
    if (!start.validity.valid || !end.validity.valid || start.value > end.value) {
      error.textContent = 'Choose a valid date range from January 1, 1968 through January 1, 2025, with the start before or on the end date.';
      error.hidden = false;
      $('download').disabled = true;
      return;
    }
    error.hidden = true;
    limit = page;
    const filters = {topic: $('topic').value, start: start.value, end: end.value};
    renderResearch($('topic-research'), citation => citation.topics.some(topic =>
      topic === filters.topic || catalog.get(topic)?.family === filters.topic || filters.topic === 'all-topics'));
    $('study-note').hidden = !(selected.has('53') && filters.start <= '2012-06-01' && filters.end >= '2012-06-01');
    const changes = buildView(snapshot, filters, selected);
    bills = document.querySelector('input[name="count-mode"]:checked').value === 'bills';
    current = bills ? buildBillView(changes, legislation, selected) : changes;
    $('map-heading').textContent = bills ? 'Verified bills & rules by state' : 'Changes by state';
    $('count-label').textContent = bills ? 'Verified bills & rules' : 'Recorded policy changes';
    $('count-definition').textContent = bills ?
      'Includes initiatives. Each is counted once if a linked APIS change meets these filters.' :
      'Counted once per state, policy topic, and effective date.';
    $('partial-label').textContent = bills ? billCoverageLabels.partial : coverageLabels.partial;
    $('uncovered-label').textContent = bills ? billCoverageLabels.none : coverageLabels.none;
    $('legend').firstElementChild.hidden = bills;
    $('legend').classList.toggle('bills-scale', bills);
    $('records-heading').textContent = bills ? 'Verified bills & rules' : 'Policy changes';
    $('download').textContent = bills ? 'Download linked bills CSV' : 'Download filtered CSV';
    for (const [id, health] of current.state) {
      const path = map.nodes.get(id);
      path.dataset.band = band(health.count);
      path.dataset.coverage = health.status;
      path.classList.toggle('selected', selected.has(id));
      const {checkbox, info} = inputs.get(id);
      checkbox.checked = selected.has(id);
      info.textContent = mapStatus(health);
    }
    map.dc.classList.toggle('selected', selected.has('11'));
    map.dc.dataset.band = band(current.state.get('11').count);
    map.dc.dataset.coverage = current.state.get('11').status;
    $('map-total').textContent = formatCount(current.nationalTotal);
    $('map-scope').textContent = bills ?
      'Pilot links for Washington I‑1183. Legislative review is incomplete.' :
      'Across the 50 states and D.C. for these filters';
    $('clear').hidden = !selected.size;
    const chips = [...selected].map(id => {
      const button = el('button', {type:'button', class:'chip',
        'aria-label':'Remove ' + stateById.get(id).name}, stateById.get(id).abbr + ' ×');
      button.addEventListener('click', () => {
        selected.delete(id);
        refresh();
        $('picker').querySelector('summary').focus();
      });
      return button;
    });
    $('chips').replaceChildren(...chips);
    const n = current.records.length;
    const unit = bills ? (n === 1 ? ' verified bill or rule' : ' verified bills or rules') :
      (n === 1 ? ' recorded change' : ' recorded changes');
    $('result-summary').textContent = formatCount(n) + unit +
      (bills ? ' · ' + formatCount(current.unlinked) +
        (current.unlinked === 1 ? ' APIS change without a verified link' : ' APIS changes without verified links') :
        (selected.size ? ' in ' + selected.size + (selected.size === 1 ? ' selected jurisdiction' : ' selected jurisdictions') : ' nationwide'));
    $('download').disabled = !n;
    const empty = $('empty');
    empty.hidden = Boolean(n);
    if (!n) {
      const context = selected.size ? [...selected].map(id => current.state.get(id)) : [...current.state.values()];
      const allFull = context.every(item => item.status === 'full');
      empty.textContent = bills ? 'No verified legislative links for this selection. The pilot has reviewed two APIS changes tied to Washington’s I‑1183.' :
        allFull ? 'No policy changes recorded for this selection.' :
        'No policy changes recorded for this selection. Check the map for partial or unavailable coverage.';
    }
    renderRecords();
  }

  $('filters').addEventListener('submit', event => { event.preventDefault(); refresh(); });
  $('filters').addEventListener('change', refresh);
  document.querySelector('.count-mode').addEventListener('change', refresh);
  $('preset').addEventListener('click', () => {
    $('start').value = '2009-01-01';
    $('end').value = '2014-12-31';
    $('topic').value = 'alcohol_menu';
    selected.clear();
    selected.add('53');
    refresh();
  });
  $('clear').addEventListener('click', () => {
    selected.clear();
    refresh();
    $('picker').querySelector('summary').focus();
  });
  $('more').addEventListener('click', () => {
    const firstNew = limit;
    limit += page;
    renderRecords();
    document.querySelectorAll('.record-button')[firstNew]?.focus();
  });
  $('download').addEventListener('click', () => {
    const columns = bills ? ['id','fips','title','type','official_text','timeline_source','milestones','linked_changes'] : snapshot.columns;
    const rows = bills ? current.records.map(row => ({...row, milestones:JSON.stringify(row.milestones),
      linked_changes:JSON.stringify(row.links)})) : current.records;
    const url = URL.createObjectURL(new Blob([csvText(columns, rows)], {type:'text/csv;charset=utf-8'}));
    const link = el('a', {href:url, download:bills ? 'apis-linked-bills.csv' : 'apis-0.1.0-filtered-changes.csv'});
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  refresh();
  $('loading').hidden = true;
  $('explorer').hidden = false;
}

main().catch(error => {
  $('loading').textContent = 'The dashboard snapshot could not load. You can still download the full dataset above.';
  console.error(error);
});
