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

  function tombstone(pkg, risen, onSelect) {
    const status = statusOf(pkg, risen);
    const li = el('li');
    const node = risen ? el('button', 'tomb risen') : el('div', 'tomb ' + status);
    if (risen) {
      node.type = 'button';
      node.setAttribute('aria-pressed', 'false');
      node.setAttribute('aria-controls', 'proof-body');
      node.dataset.name = pkg.name;
      node.addEventListener('click', function () { onSelect(pkg.name); });
    }

    node.appendChild(el('span', 'name', pkg.name));
    node.appendChild(el('span', 'ver', pkg.resolvedVersion ? 'version ' + pkg.resolvedVersion : 'version unknown'));

    if (pkg.error) {
      node.appendChild(el('span', 'facts', 'Scan error: ' + pkg.error));
    } else {
      node.appendChild(el('span', 'facts',
        yearsText(pkg.yearsSinceRelease)));
      node.appendChild(el('span', 'facts',
        nf.format(pkg.weeklyDownloads) + ' downloads a week'));
    }

    const cves = cveIds(pkg);
    if (cves.length) {
      const shown = cves.slice(0, 3).join(', ');
      const more = cves.length > 3 ? ' and ' + (cves.length - 3) + ' more' : '';
      const label = risen ? 'Hole closed: ' + shown + more : plural(cves.length, 'known hole') + ': ' + shown + more;
      node.appendChild(el('span', risen ? 'cves closed' : 'cves', label));
    }

    node.appendChild(el('span', 'badge', BADGES[status] || status));
    if (risen) node.appendChild(el('span', 'badge-hint muted', 'Select to see the proof'));

    if (status === 'haunted') li.appendChild(ghostSvg());
    li.appendChild(node);
    return li;
  }

  function big(value, label, note) {
    const wrap = el('div', 'big');
    wrap.appendChild(el('dd', null, value));
    wrap.appendChild(el('dt', null, label));
    if (note) wrap.appendChild(el('small', 'note', note));
    return wrap;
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
      const t = el('span', 'muted', 'Proved ' + new Date(proof.provedAt).toISOString().slice(0, 10));
      head.appendChild(t);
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
    nums.appendChild(big(nf.format(matched) + ' / ' + nf.format(totalRuns),
      'random inputs gave the same result as the original'));
    nums.appendChild(big(nf.format(blocked) + ' / ' + nf.format(exploits.length),
      'attacks work on the original and are blocked on the risen version'));
    const mutNote = [];
    if (m.runs !== undefined) mutNote.push(nf.format(m.runs) + ' runs per mutant');
    if (m.seed !== undefined) mutNote.push('seed ' + m.seed);
    nums.appendChild(big(nf.format(m.caught) + ' / ' + nf.format(m.total),
      'broken copies of the risen code caught by the tests', mutNote.join(', ')));
    card.appendChild(nums);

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
        const tr = el('tr');
        const th = el('th', null, e.id);
        th.scope = 'row';
        tr.appendChild(th);
        tr.appendChild(el('td', null, e.cve || 'none'));
        tr.appendChild(el('td', e.original === 'attacked' ? 'res-bad' : '',
          e.original === 'attacked' ? 'Works on original' : String(e.original)));
        tr.appendChild(el('td', e.risen === 'blocked' ? 'res-good' : 'res-bad',
          e.risen === 'blocked' ? 'Blocked' : 'Still works'));
        tbody.appendChild(tr);
      });
      table.appendChild(tbody);
      wrap.appendChild(table);
      card.appendChild(wrap);
      // Stacked cards for narrow screens; CSS shows one of table or cards.
      const list = el('ul', 'exploit-cards');
      list.setAttribute('aria-label', 'Exploit results');
      exploits.forEach(function (e) {
        const item = el('li');
        item.appendChild(el('strong', 'ex-name', e.id));
        const rows = [
          ['CVE', e.cve || 'none', ''],
          ['Original', e.original === 'attacked' ? 'Works on original' : String(e.original), e.original === 'attacked' ? 'res-bad' : ''],
          ['Risen', e.risen === 'blocked' ? 'Blocked' : 'Still works', e.risen === 'blocked' ? 'res-good' : 'res-bad']
        ];
        rows.forEach(function (r) {
          const row = el('p', 'ex-row');
          row.appendChild(el('span', 'ex-label', r[0]));
          row.appendChild(el('span', r[2], r[1]));
          item.appendChild(row);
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
      Object.keys(proofs).forEach(function (n) { proofBody.appendChild(proofCard(proofs[n], null)); });
      if (Object.keys(proofs).length) proofBody.querySelector('.muted') && proofBody.removeChild(proofBody.querySelector('.muted'));
      return;
    }

    const scanned = graveyard.scannedAt ? new Date(graveyard.scannedAt).toISOString().slice(0, 10) : 'an unknown date';
    const risenCount = graveyard.packages.filter(function (p) { return isRisen(p, proofs); }).length;
    const hauntedCount = graveyard.packages.filter(function (p) {
      return !isRisen(p, proofs) && p.status === 'haunted';
    }).length;
    meta.textContent = 'Scan of ' + graveyard.project + ' on ' + scanned + ': ' +
      plural(graveyard.packages.length, 'dependency').replace('dependencys', 'dependencies') + ', ' +
      nf.format(risenCount) + ' risen, ' + nf.format(hauntedCount) + ' still haunted.';

    const order = { risen: 0, haunted: 1, dead: 2, alive: 3, unknown: 4 };
    const rows = graveyard.packages.map(function (p) { return { pkg: p, risen: isRisen(p, proofs) }; });
    rows.sort(function (a, b) {
      return (order[statusOf(a.pkg, a.risen)] - order[statusOf(b.pkg, b.risen)]) || a.pkg.name.localeCompare(b.pkg.name);
    });

    function select(name) {
      const pkgRow = rows.find(function (r) { return r.pkg.name === name; });
      proofBody.replaceChildren(proofCard(proofs[name], pkgRow ? pkgRow.pkg : null));
      tombs.querySelectorAll('button.tomb').forEach(function (b) {
        b.setAttribute('aria-pressed', b.dataset.name === name ? 'true' : 'false');
      });
    }

    rows.forEach(function (r) { tombs.appendChild(tombstone(r.pkg, r.risen, select)); });

    const firstRisen = rows.find(function (r) { return r.risen; });
    if (firstRisen) select(firstRisen.pkg.name);
    else if (!names.length) proofBody.replaceChildren(el('p', 'muted', 'No package has been proved yet.'));
  }

  main().catch(function (err) {
    showError('The page failed to start: ' + (err && err.message ? err.message : 'unknown error') + '.');
  });
})();
