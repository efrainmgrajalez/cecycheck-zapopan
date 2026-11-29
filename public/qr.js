(function (global) {
  const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
  for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
  const gfMul = (a, b) => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]);
  function rsGenPoly(ecLen) {
    let g = [1];
    for (let i = 0; i < ecLen; i++) {
      const next = new Array(g.length + 1).fill(0), f = EXP[i];
      for (let j = 0; j < g.length; j++) { next[j] ^= g[j]; next[j + 1] ^= gfMul(g[j], f); }
      g = next;
    }
    return g;
  }
  function rsEncode(data, ecLen) {
    const gen = rsGenPoly(ecLen), res = data.concat(new Array(ecLen).fill(0));
    for (let i = 0; i < data.length; i++) {
      const c = res[i];
      if (c !== 0) for (let j = 0; j < gen.length; j++) res[i + j] ^= gfMul(gen[j], c);
    }
    return res.slice(data.length);
  }
  const SPECS = { 1:[26,7,1],2:[44,10,1],3:[70,15,1],4:[100,20,1],5:[134,26,1],6:[172,18,2],7:[196,20,2],8:[242,24,2],9:[292,30,2],10:[346,18,4] };
  const ALIGN = { 1:[],2:[6,18],3:[6,22],4:[6,26],5:[6,30],6:[6,34],7:[6,22,38],8:[6,24,42],9:[6,26,46],10:[6,28,50] };
  function encodeData(text) {
    const bytes = Array.from(new TextEncoder().encode(text));
    let ver = 1;
    while (ver <= 10) {
      const [total, ec, blocks] = SPECS[ver], dataCap = total - ec * blocks;
      const headerBits = 4 + (ver <= 9 ? 8 : 16);
      if (Math.ceil((headerBits + bytes.length * 8) / 8) <= dataCap) break;
      ver++;
    }
    const [total, ec, blocks] = SPECS[ver], dataCap = total - ec * blocks, bits = [];
    const pushBits = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1); };
    pushBits(0b0100, 4); pushBits(bytes.length, ver <= 9 ? 8 : 16);
    for (const b of bytes) pushBits(b, 8);
    pushBits(0, Math.min(4, dataCap * 8 - bits.length));
    while (bits.length % 8 !== 0) bits.push(0);
    const cw = [];
    for (let i = 0; i < bits.length; i += 8) { let v = 0; for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j]; cw.push(v); }
    const pads = [0xec, 0x11];
    for (let i = 0; cw.length < dataCap; i++) cw.push(pads[i % 2]);
    const baseLen = Math.floor(dataCap / blocks), extra = dataCap % blocks, dataBlocks = [], ecBlocks = [];
    let offset = 0;
    for (let b = 0; b < blocks; b++) {
      const len = baseLen + (b >= blocks - extra ? 1 : 0), slice = cw.slice(offset, offset + len);
      offset += len; dataBlocks.push(slice); ecBlocks.push(rsEncode(slice, ec));
    }
    const out = [], maxDataLen = Math.max(...dataBlocks.map(b => b.length));
    for (let i = 0; i < maxDataLen; i++) for (const b of dataBlocks) if (i < b.length) out.push(b[i]);
    for (let i = 0; i < ec; i++) for (const b of ecBlocks) out.push(b[i]);
    return { ver, codewords: out };
  }
  function buildMatrix(ver, codewords) {
    const size = ver * 4 + 17, m = Array.from({ length: size }, () => new Int8Array(size).fill(-1));
    const fixed = Array.from({ length: size }, () => new Uint8Array(size));
    const setMod = (r, c, v) => { if (r >= 0 && c >= 0 && r < size && c < size) { m[r][c] = v ? 1 : 0; fixed[r][c] = 1; } };
    const drawFinder = (r0, c0) => {
      for (let r = -1; r <= 7; r++) for (let c = -1; c <= 7; c++) {
        const rr = r0 + r, cc = c0 + c;
        if (rr < 0 || cc < 0 || rr >= size || cc >= size) continue;
        const inBox = r >= 0 && r <= 6 && c >= 0 && c <= 6;
        setMod(rr, cc, inBox && (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4)));
      }
    };
    drawFinder(0, 0); drawFinder(0, size - 7); drawFinder(size - 7, 0);
    for (let i = 8; i < size - 8; i++) { setMod(6, i, i % 2 === 0); setMod(i, 6, i % 2 === 0); }
    for (const r of ALIGN[ver]) for (const c of ALIGN[ver]) {
      if (fixed[r][c]) continue;
      for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) setMod(r + dr, c + dc, Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0));
    }
    for (let i = 0; i < 9; i++) { if (i !== 6) { fixed[8][i] = 1; fixed[i][8] = 1; } if (i < 8) { fixed[8][size - 1 - i] = 1; fixed[size - 1 - i][8] = 1; } }
    setMod(size - 8, 8, 1);
    if (ver >= 7) for (let i = 0; i < 6; i++) for (let j = 0; j < 3; j++) { fixed[i][size - 11 + j] = 1; fixed[size - 11 + j][i] = 1; }
    const bits = [];
    for (const cw of codewords) for (let i = 7; i >= 0; i--) bits.push((cw >> i) & 1);
    let bitIdx = 0, up = true;
    for (let col = size - 1; col > 0; col -= 2) {
      if (col === 6) col--;
      for (let i = 0; i < size; i++) {
        const r = up ? size - 1 - i : i;
        for (let dc = 0; dc < 2; dc++) {
          const c = col - dc;
          if (!fixed[r][c]) {
            const bit = bitIdx < bits.length ? bits[bitIdx++] : 0;
            m[r][c] = (r + c) % 2 === 0 ? bit ^ 1 : bit;
          }
        }
      }
      up = !up;
    }
    const fmt = 0b111011111000100;
    for (let i = 0; i < 15; i++) {
      const bit = (fmt >> i) & 1;
      if (i < 6) m[i][8] = bit; else if (i < 8) m[i + 1][8] = bit; else m[size - 15 + i][8] = bit;
      if (i < 8) m[8][size - 1 - i] = bit; else if (i < 9) m[8][15 - i] = bit; else m[8][14 - i] = bit;
    }
    return m;
  }
  global.renderQRCode = function (canvas, text, pxSize = 260) {
    const { ver, codewords } = encodeData(text);
    const matrix = buildMatrix(ver, codewords);
    const n = matrix.length, quiet = 4, total = n + quiet * 2, scale = Math.max(2, Math.floor(pxSize / total));
    canvas.width = total * scale; canvas.height = total * scale;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#0f172a';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (matrix[r][c] === 1) ctx.fillRect((c + quiet) * scale, (r + quiet) * scale, scale, scale);
  };
})(window);
