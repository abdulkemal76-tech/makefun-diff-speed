// A fast, exact drop-in for makefun-diff 1.0.0's patch.
//
// run(input) returns, for input { old, new } (two texts), exactly the patch
// makefun-diff 1.0.0 returns, as one JSON string. Written from the brief's
// spec: lines cut after every "\n" only; the common prefix, then the common
// suffix of what is left; between them Myers's greedy search that keeps, on
// each diagonal, the path reaching furthest into the old text and, on a tie,
// the deletion's path; no edge-diagonal pruning; every equal run followed as
// far as it goes; the first path to reach both ends is the script. The patch
// shows up to 3 kept lines around each change run, merges runs at most 6 kept
// lines apart into one hunk, lists deletions before insertions, and writes a
// line that ends its text without a newline with one, followed by a "%" line.
//
// Speed: lines are hashed to integer ids once (a Map, so equality stays
// exact), and the search runs over typed arrays. The forward pass stores one
// Uint32Array of furthest x per diagonal per edit distance d (x+2, 0 meaning
// "no path"); the script is then recovered by walking those arrays back
// down, re-applying the same tie-break at every step, so the recovered path
// is the one the forward search found. No per-step allocation in the hot
// loop, nothing cached between cases.

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** A text's lines, each with its "\n" (the last one without, when the text does not end in one). */
function splitLines(text) {
  const lines = [];
  let start = 0;
  for (;;) {
    const idx = text.indexOf('\n', start);
    if (idx === -1) {
      if (start < text.length) lines.push(text.slice(start));
      return lines;
    }
    lines.push(text.slice(start, idx + 1));
    start = idx + 1;
  }
}

/** Integer ids for lines, one id per distinct line string (exact: a Map, no hash collisions). */
function lineIds(lines, map) {
  const ids = new Uint32Array(lines.length);
  for (let i = 0; i < lines.length; i++) {
    const s = lines[i];
    let id = map.get(s);
    if (id === undefined) {
      id = map.size;
      map.set(s, id);
    }
    ids[i] = id;
  }
  return ids;
}

/** makefun-diff 1.0.0's patch of input.old into input.new. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const aLines = splitLines(input.old);
  const bLines = splitLines(input.new);
  const n = aLines.length;
  const m = bLines.length;
  const map = new Map();
  const A = lineIds(aLines, map);
  const B = lineIds(bLines, map);

  // The common prefix, then the common suffix of the lines left.
  let prefix = 0;
  while (prefix < n && prefix < m && A[prefix] === B[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && A[n - 1 - suffix] === B[m - 1 - suffix]) suffix++;

  const N = n - prefix - suffix; // old lines between prefix and suffix
  const M = m - prefix - suffix; // new lines between prefix and suffix
  const a0 = prefix;
  const b0 = prefix;

  // The middle's edit script as ops (KEEP/DELETE/INSERT), in forward order.
  const ops = [];
  if (N > 0 || M > 0) {
    // ---- Forward Myers search, storing one V array per d. ----
    // V[d][k + d] holds the furthest old position x reached on diagonal k
    // after d edits and its snake, stored as x + 2 (0 = no path on k).
    const V = [];
    let x = -1;
    let y = -1;
    while (x + 1 < N && y + 1 < M && A[a0 + x + 1] === B[b0 + y + 1]) {
      x++;
      y++;
    }
    const v0 = new Uint32Array(1);
    v0[0] = x + 2;
    V.push(v0);
    let dEnd = 0;
    let kEnd = 0;
    let xEnd = x;
    let found = x + 1 >= N && y + 1 >= M;
    if (!found) {
      outer: for (let d = 1; d <= N + M; d++) {
        const prev = V[d - 1];
        const cur = new Uint32Array(2 * d + 1);
        V.push(cur);
        const last = 2 * d - 2; // highest valid index in prev
        const aEnd = a0 + N;
        const bEnd = b0 + M;
        // sCarry holds prev[j - 2] for the current j (the value loaded as the
        // insertion candidate two diagonals ago), so each entry is read once.
        let sCarry = 0;
        for (let j = 0; j <= 2 * d; j += 2) {
          const k = j - d;
          let byDel = -2;
          let byIns = -2;
          if (sCarry !== 0) {
            const xd = sCarry - 2;
            if (xd + 1 < N) byDel = xd + 1; // one old line past the k-1 path (a deletion)
          }
          let s = 0;
          if (j <= last) {
            s = prev[j];
            if (s !== 0) {
              const xi = s - 2;
              if (xi - k < M) byIns = xi; // one new line past the k+1 path (an insertion)
            }
          }
          sCarry = s;
          if (byDel === -2 && byIns === -2) {
            cur[j] = 0;
            continue;
          }
          // Furthest into the old text wins; on a tie the deletion's path.
          let ai = a0 + (byDel >= byIns ? byDel : byIns);
          let bi = b0 + ai - a0 - k;
          while (ai + 1 < aEnd && bi + 1 < bEnd && A[ai + 1] === B[bi + 1]) {
            ai++;
            bi++;
          }
          const xx = ai - a0;
          cur[j] = xx + 2;
          if (xx + 1 >= N && bi + 1 >= bEnd) {
            dEnd = d;
            kEnd = k;
            xEnd = xx;
            found = true;
            break outer;
          }
        }
      }
      if (!found) throw new Error('makefun-diff: the search ended without reaching both ends');
    }

    // ---- Backtrack through the stored V arrays, re-applying the tie-break. ----
    let d = dEnd;
    let k = kEnd;
    let xx = xEnd;
    let yy = xx - k;
    while (d > 0) {
      const prev = V[d - 1];
      const j = k + d;
      let byDel = -2;
      let byIns = -2;
      if (j >= 2) {
        const s = prev[j - 2];
        if (s !== 0) {
          const xd = s - 2;
          if (xd + 1 < N) byDel = xd + 1;
        }
      }
      if (j <= 2 * d - 2) {
        const s = prev[j];
        if (s !== 0) {
          const xi = s - 2;
          if (xi - k < M) byIns = xi;
        }
      }
      const x0 = byDel >= byIns ? byDel : byIns; // the point before this step's snake
      while (xx > x0) {
        ops.push(KEEP);
        xx--;
        yy--;
      }
      if (byDel >= byIns) {
        ops.push(DELETE);
        xx = x0 - 1;
        k = k - 1;
      } else {
        ops.push(INSERT);
        k = k + 1;
        yy = yy - 1;
      }
      d--;
    }
    while (xx > -1) {
      ops.push(KEEP);
      xx--;
      yy--;
    }
    ops.reverse();
  }

  // ---- Runs of the edit script over the whole texts. ----
  const runs = [];
  const pushRun = (kind, count) => {
    const r = runs[runs.length - 1];
    if (r !== undefined && r.kind === kind) r.count += count;
    else runs.push({ kind, count });
  };
  if (prefix > 0) pushRun(KEEP, prefix);
  for (let i = 0; i < ops.length; i++) pushRun(ops[i], 1);
  if (suffix > 0) pushRun(KEEP, suffix);

  // ---- Change runs: each a stretch of deletions and insertions between kept lines. ----
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // ---- Hunks: change runs at most 6 kept lines apart share one. ----
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 6) h.push(c);
    else hunks.push([c]);
  }

  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - 3);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(3, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) {
        const line = aLines[at];
        out.push(line.charCodeAt(line.length - 1) === 10 ? '=' + line : '=' + line + '\n%\n');
      }
      for (let i = 0; i < c.dels; i++) {
        const line = aLines[c.o + i];
        out.push(line.charCodeAt(line.length - 1) === 10 ? '-' + line : '-' + line + '\n%\n');
      }
      for (let i = 0; i < c.ins; i++) {
        const line = bLines[c.p + i];
        out.push(line.charCodeAt(line.length - 1) === 10 ? '+' + line : '+' + line + '\n%\n');
      }
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) {
      const line = aLines[at];
      out.push(line.charCodeAt(line.length - 1) === 10 ? '=' + line : '=' + line + '\n%\n');
    }
  }
  return out.join('');
}
