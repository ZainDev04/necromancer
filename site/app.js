'use strict';
/**
 * Graveyard page. Reads only committed data files and renders them.
 * Every number shown comes from those files.
 */
(function () {
  const REPO = 'https://github.com/ZainDev04/necromancer';
  const nf = new Intl.NumberFormat('en-US');
  /** Create an element with optional class and text. Text is never parsed as HTML. */
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function showError(message) {
    const p = el('p', null, message);
    document.getElementById('errors').appendChild(p);
  }
  /** Fetch JSON; on failure show which file failed and return null. */
  async function loadJson(path) {
    try {
      const res = await fetch(path, { cache: 'no-cache' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.json();
    } catch (err) {
      showError('Could not load ' + path + ' (' + (err && err.message ? err.message : 'unknown error') + ').');
      return null;
    }
  }
  /** Same naming rule as the crypt folders: "/" becomes "__". */
  function folderName(name) {
    return name.replace(/\//g, '__');
  }
  function ghostSvg() {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('class', 'ghost');
    svg.setAttribute('viewBox', '0 0 48 54');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    const body = document.createElementNS(ns, 'path');
    body.setAttribute('d', 'M24 2C12 2 5 11 5 23v27l6-5 6 5 7-5 7 5 6-5 6 5V23C43 11 36 2 24 2z');
    body.setAttribute('fill', '#ece6d9');
    body.setAttribute('fill-opacity', '0.85');
    svg.appendChild(body);
    [16, 31].forEach(function (cx) {
      const eye = document.createElementNS(ns, 'ellipse');
      eye.setAttribute('cx', String(cx));
      eye.setAttribute('cy', '23');
      eye.setAttribute('rx', '3');
      eye.setAttribute('ry', '4.5');
      eye.setAttribute('fill', '#0f0e13');
      svg.appendChild(eye);
    });
    const mouth = document.createElementNS(ns, 'ellipse');
    mouth.setAttribute('cx', '24');
    mouth.setAttribute('cy', '35');
    mouth.setAttribute('rx', '3.5');
    mouth.setAttribute('ry', '4');
    mouth.setAttribute('fill', '#0f0e13');
    mouth.setAttribute('fill-opacity', '0.7');
    svg.appendChild(mouth);
    return svg;
  }
  function cveIds(pkg) {
    const ids = [];
    (pkg.vulns || []).forEach(function (v) {
      const aliases = (v.aliases || []).filter(function (a) { return /^CVE-/.test(a); });
      (aliases.length ? aliases : [v.id]).forEach(function (id) {
        if (ids.indexOf(id) === -1) ids.push(id);
      });
    });
    return ids;
  }
  function plural(n, word) {
    return nf.format(n) + ' ' + word + (n === 1 ? '' : 's');
  }
  function yearsText(n) {
    if (n === 0) return 'Released this year';
    return plural(n, 'year') + ' since release';
  }
  /** A package is risen when its proof report exists and passed. */
  function isRisen(pkg, proofs) {
    const proof = proofs[pkg.name];
    return Boolean(proof && proof.passed);
  }
  function statusOf(pkg, risen) {
    if (risen) return 'risen';
    if (pkg.error) return 'unknown';
    return pkg.status || 'unknown';
  }
  const BADGES = {
    risen: 'Risen',
    haunted: 'Haunted',
    dead: 'Dead',
    alive: 'Alive',
    unknown: 'Unknown'
  };
  /** Particle settings for the risen stone: x, start height, size, duration, delay, sideways drift. */
  const SPARKS = [
    ['18%', '62%', '5px', '6s', '0s', '-.6rem'],
    ['34%', '70%', '4px', '7s', '1.4s', '.5rem'],
    ['50%', '78%', '6px', '8s', '.7s', '-.3rem'],
    ['66%', '68%', '4px', '6.5s', '2.2s', '.7rem'],
    ['80%', '60%', '5px', '7.5s', '3.1s', '-.5rem'],
    ['42%', '84%', '3px', '9s', '4s', '.4rem'],
    ['58%', '56%', '4px', '8.5s', '5s', '-.7rem']
  ];
  function sparkNodes() {
    return SPARKS.map(function (s) {
      const node = el('span', 'spark');
      node.setAttribute('aria-hidden', 'true');
      node.style.setProperty('--x', s[0]);
      node.style.setProperty('--y', s[1]);
      node.style.setProperty('--s', s[2]);
      node.style.setProperty('--t', s[3]);
      node.style.setProperty('--d', s[4]);
      node.style.setProperty('--dx', s[5]);
      return node;
    });
  }
  function tombstone(pkg, risen, index, onSelect) {
    const status = statusOf(pkg, risen);
    // Stones differ a little in height and in the shape of the top.
    const variant = 'h' + (index % 3 + 1) + (index % 4 === 2 ? ' r2' : '');
    const li = el('li', risen ? 'risen' : variant);
    const node = risen ? el('button', 'tomb risen') : el('div', 'tomb ' + status);
    if (risen) {
      node.type = 'button';
      node.setAttribute('aria-pressed', 'false');
      node.setAttribute('aria-controls', 'proof-body');
      node.dataset.name = pkg.name;
      node.addEventListener('click', function () { onSelect(pkg.name, true); });
      node.appendChild(el('span', 'ribbon', 'Risen'));
    }
    node.appendChild(el('span', 'name', pkg.name));
    node.appendChild(el('span', 'ver', pkg.resolvedVersion ? 'version ' + pkg.resolvedVersion : 'version unknown'));
    if (pkg.error) {
      node.appendChild(el('span', 'facts', 'Scan error: ' + pkg.error));
    } else {
      node.appendChild(el('span', 'facts', yearsText(pkg.yearsSinceRelease)));
      node.appendChild(el('span', 'facts', nf.format(pkg.weeklyDownloads) + ' downloads a week'));
    }
    const cves = cveIds(pkg);
    if (cves.length) {
      const shown = cves.slice(0, 3).join(', ');
      const more = cves.length > 3 ? ' and ' + (cves.length - 3) + ' more' : '';
      const label = risen ? 'Hole closed: ' + shown + more : plural(cves.length, 'known hole') + ': ' + shown + more;
      node.appendChild(el('span', risen ? 'cves closed' : 'cves', label));
    }
    if (risen) node.appendChild(el('span', 'badge-hint', 'Select to see the proof'));
    else node.appendChild(el('span', 'badge', BADGES[status] || status));
    if (status === 'haunted') li.appendChild(ghostSvg());
    if (risen) sparkNodes().forEach(function (s) { li.appendChild(s); });
    li.appendChild(node);
    return li;
  }
  /** One big number: label, value with an "of total" part, one plain line, optional small note. */
  function big(label, value, total, line, note) {
    const wrap = el('div', 'big');
    wrap.appendChild(el('dt', null, label));
    const dd = el('dd', 'value', nf.format(value));
    dd.appendChild(el('span', 'of', 'of ' + nf.format(total)));
    wrap.appendChild(dd);
    wrap.appendChild(el('dd', 'line', line));
    if (note) wrap.appendChild(el('dd', 'note', note));
    return wrap;
  }
  /**
   * Attack snippets for known exploit ids. The code text is fixed; what each
   * side prints comes from the proof report ("attacked" or "blocked").
   */
  const ATTACKS = {
    'proto-path-string': {
      call: "set({}, '__proto__.polluted', 'yes');",
      probe: 'console.log(({}).polluted);',
      hit: 'yes',
      miss: 'undefined'
    }
  };
  function codePane(kind, title, lines, comment, output) {
    const pane = el('figure', 'code-pane ' + kind);
    pane.appendChild(el('figcaption', 'code-title', title));
    const pre = el('pre');
    const code = el('code');
    code.appendChild(document.createTextNode(lines.join('\n') + '\n'));
    code.appendChild(el('span', 'c', comment));
    code.appendChild(el('span', 'out', output));
    pre.appendChild(code);
    pane.appendChild(pre);
    return pane;
  }
  /** Before and after panel for the first exploit that has a known snippet. */
  function codeCompare(proof) {
    const exploit = (proof.exploits || []).find(function (e) { return ATTACKS[e.id]; });
    if (!exploit) return null;
    const a = ATTACKS[exploit.id];
    const folder = folderName(proof.name);
    const wrap = el('div', 'code-compare');
    wrap.setAttribute('role', 'group');
    wrap.setAttribute('aria-label', 'The same attack on the original and on the risen package');
    wrap.appendChild(codePane('bad', 'Original: ' + proof.name + ' ' + proof.version, [
      "const set = require('" + proof.name + "');", a.call, a.probe
    ], '// the attack worked: every object now has the property\n',
    '> ' + (exploit.original === 'attacked' ? a.hit : a.miss)));
    wrap.appendChild(codePane('good', 'Risen: crypt/' + folder + '/risen', [
      "const set = require('./crypt/" + folder + "/risen');", a.call, a.probe
    ], '// the attack was blocked: nothing was added\n',
    '> ' + (exploit.risen === 'blocked' ? a.miss : a.hit)));
    return wrap;
  }
  function exploitResult(e) {
    return {
      original: e.original === 'attacked' ? 'Works on original' : String(e.original),
      originalClass: e.original === 'attacked' ? 'res-bad' : '',
      risen: e.risen === 'blocked' ? 'Blocked' : 'Still works',
      risenClass: e.risen === 'blocked' ? 'res-good' : 'res-bad'
    };
  }
  function proofCard(proof, pkg) {
    const card = el('article', 'proof-card');
    card.setAttribute('aria-labelledby', 'proof-h-' + folderName(proof.name));
    const head = el('div', 'proof-head');
    const h = el('h3', null, proof.name + ' ' + proof.version);
    h.id = 'proof-h-' + folderName(proof.name);
    head.appendChild(h);
    head.appendChild(el('span', 'verdict ' + (proof.passed ? 'pass' : 'fail'),
      proof.passed ? 'Risen: all checks passed' : 'Not risen: a check failed'));
    if (proof.provedAt) {
      head.appendChild(el('span', 'muted', 'Proved ' + new Date(proof.provedAt).toISOString().slice(0, 10)));
    }
    card.appendChild(head);
    // Big numbers.
    const props = proof.properties || [];
    const totalRuns = props.reduce(function (s, p) { return s + p.runs; }, 0);
    const matched = props.reduce(function (s, p) { return s + (p.passed ? p.runs : 0); }, 0);
    const exploits = proof.exploits || [];
    const blocked = exploits.filter(function (e) { return e.original === 'attacked' && e.risen === 'blocked'; }).length;
    const m = proof.mutation || { total: 0, caught: 0 };
    const nums = el('dl', 'big-numbers');
    nums.appendChild(big('Inputs matched', matched, totalRuns,
      'Random inputs gave the same result in the original and in the risen version.'));
    nums.appendChild(big('Exploits blocked', blocked, exploits.length,
      'Each attack works on the original and fails on the risen version.'));
    const mutNote = [];
    if (m.runs !== undefined) mutNote.push(nf.format(m.runs) + ' runs per mutant');
    if (m.seed !== undefined) mutNote.push('seed ' + m.seed);
    nums.appendChild(big('Mutants caught', m.caught, m.total,
      'Deliberately broken copies of the risen code that the tests caught.', mutNote.join(', ')));
    card.appendChild(nums);
    const compare = codeCompare(proof);
    if (compare) card.appendChild(compare);
    // Exploit table.
    if (exploits.length) {
      const wrap = el('div', 'table-wrap');
      const table = el('table', 'exploits');
      table.appendChild(el('caption', null, 'Exploit results'));
      const thead = el('thead');
      const hr = el('tr');
      ['Attack', 'CVE', 'Original', 'Risen'].forEach(function (t) {
        const th = el('th', null, t);
        th.scope = 'col';
        hr.appendChild(th);
      });
      thead.appendChild(hr);
      table.appendChild(thead);
      const tbody = el('tbody');
      exploits.forEach(function (e) {
        const r = exploitResult(e);
        const tr = el('tr');
        const th = el('th', null, e.id);
        th.scope = 'row';
        tr.appendChild(th);
        tr.appendChild(el('td', null, e.cve || 'none'));
        tr.appendChild(el('td', r.originalClass, r.original));
        tr.appendChild(el('td', r.risenClass, r.risen));
        tbody.appendChild(tr);
      });
      table.appendChild(tbody);
      wrap.appendChild(table);
      card.appendChild(wrap);
      // Stacked cards for narrow screens; CSS shows one of table or cards.
      const list = el('ul', 'exploit-cards');
      list.setAttribute('aria-label', 'Exploit results');
      exploits.forEach(function (e) {
        const r = exploitResult(e);
        const item = el('li');
        item.appendChild(el('strong', 'ex-name', e.id));
        [['CVE', e.cve || 'none', ''], ['Original', r.original, r.originalClass], ['Risen', r.risen, r.risenClass]]
          .forEach(function (row) {
            const p = el('p', 'ex-row');
            p.appendChild(el('span', 'ex-label', row[0]));
            p.appendChild(el('span', row[2], row[1]));
            item.appendChild(p);
          });
        list.appendChild(item);
      });
      card.appendChild(list);
    }
    // Surviving mutants.
    if (m.survivors && m.survivors.length) {
      card.appendChild(el('p', 'muted', plural(m.survivors.length, 'mutant') + ' survived the tests.'));
    }
    // CVE text.
    const cves = [];
    exploits.forEach(function (e) { if (e.cve && cves.indexOf(e.cve) === -1) cves.push(e.cve); });
    if (cves.length || (pkg && pkg.vulns && pkg.vulns.length)) {
      const box = el('div', 'cve-box');
      cves.forEach(function (id) {
        box.appendChild(el('p', null, id + ' is closed in the risen version.'));
      });
      if (pkg && pkg.vulns) {
        pkg.vulns.forEach(function (v) { box.appendChild(el('p', 'muted', v.id + ': ' + v.summary)); });
      }
      card.appendChild(box);
    }
    // Links.
    const links = el('ul', 'links');
    const folder = folderName(proof.name);
    const risenLi = el('li');
    const risenA = el('a', null, 'Risen source on GitHub');
    risenA.href = REPO + '/blob/main/crypt/' + folder + '/risen/index.js';
    risenLi.appendChild(risenA);
    const origLi = el('li');
    const origA = el('a', null, 'Original on npm');
    origA.href = 'https://www.npmjs.com/package/' + proof.name + '/v/' + proof.version;
    origLi.appendChild(origA);
    links.appendChild(risenLi);
    links.appendChild(origLi);
    card.appendChild(links);
    return card;
  }
  /** Fill the hero line from the first risen package. */
  function showHeadline(pkg) {
    const node = document.getElementById('hero-headline');
    if (!node || !pkg || pkg.error) return;
    const last = pkg.yearsSinceRelease === 0
      ? 'Last release this year.'
      : 'Last release ' + plural(pkg.yearsSinceRelease, 'year') + ' ago.';
    node.appendChild(document.createTextNode(
      pkg.name + ': ' + nf.format(pkg.weeklyDownloads) + ' downloads a week. ' + last + ' '));
    node.appendChild(el('strong', null, 'Now risen.'));
    node.hidden = false;
  }
  async function main() {
    const meta = document.getElementById('yard-meta');
    const tombs = document.getElementById('tombs');
    const proofBody = document.getElementById('proof-body');
    const [graveyard, index] = await Promise.all([
      loadJson('data/graveyard.json'),
      loadJson('data/proofs/index.json')
    ]);
    // Proof reports, keyed by package name.
    const proofs = {};
    const names = index && Array.isArray(index.packages) ? index.packages : [];
    await Promise.all(names.map(async function (name) {
      const data = await loadJson('data/proofs/' + folderName(name) + '.json');
      if (data) proofs[name] = data;
    }));
    if (!graveyard || !Array.isArray(graveyard.packages)) {
      meta.textContent = 'The graveyard is empty because the scan data did not load.';
      // Proofs can still be shown without the scan data.
      const loaded = Object.keys(proofs);
      if (loaded.length) {
        proofBody.replaceChildren.apply(proofBody, loaded.map(function (n) { return proofCard(proofs[n], null); }));
      }
      return;
    }
    const scanned = graveyard.scannedAt ? new Date(graveyard.scannedAt).toISOString().slice(0, 10) : 'an unknown date';
    const risenCount = graveyard.packages.filter(function (p) { return isRisen(p, proofs); }).length;
    const hauntedCount = graveyard.packages.filter(function (p) {
      return !isRisen(p, proofs) && p.status === 'haunted';
    }).length;
    const total = graveyard.packages.length;
    meta.textContent = 'Scan of ' + graveyard.project + ' on ' + scanned + ': ' +
      nf.format(total) + (total === 1 ? ' dependency' : ' dependencies') + ', ' +
      nf.format(risenCount) + ' risen, ' + nf.format(hauntedCount) + ' still haunted.';
    const order = { risen: 0, haunted: 1, dead: 2, alive: 3, unknown: 4 };
    const rows = graveyard.packages.map(function (p) { return { pkg: p, risen: isRisen(p, proofs) }; });
    rows.sort(function (a, b) {
      return (order[statusOf(a.pkg, a.risen)] - order[statusOf(b.pkg, b.risen)]) || a.pkg.name.localeCompare(b.pkg.name);
    });
    function select(name, scroll) {
      const pkgRow = rows.find(function (r) { return r.pkg.name === name; });
      proofBody.replaceChildren(proofCard(proofs[name], pkgRow ? pkgRow.pkg : null));
      tombs.querySelectorAll('button.tomb').forEach(function (b) {
        b.setAttribute('aria-pressed', b.dataset.name === name ? 'true' : 'false');
      });
      if (scroll) document.getElementById('proof').scrollIntoView();
    }
    rows.forEach(function (r, i) { tombs.appendChild(tombstone(r.pkg, r.risen, i, select)); });
    const firstRisen = rows.find(function (r) { return r.risen; });
    if (firstRisen) {
      select(firstRisen.pkg.name, false);
      showHeadline(firstRisen.pkg);
    } else if (!names.length) {
      proofBody.replaceChildren(el('p', 'muted', 'No package has been proved yet.'));
    }
  }
  main().catch(function (err) {
    showError('The page failed to start: ' + (err && err.message ? err.message : 'unknown error') + '.');
  });
})();
