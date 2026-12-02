// Builds a tiny text PDF (Helvetica, WinAnsi so æøå and € work) for tests. makePdf(["line 1", "line 2"]) -> Buffer
export function makePdf(lines) {
  const esc = (s) => Array.from(s).map((ch) => {
    const win = { "€": 0x80, "–": 0x96 }[ch] ?? ch.charCodeAt(0);
    if (ch === "(" || ch === ")" || ch === "\\") return "\\" + ch;
    return win > 126 ? "\\" + win.toString(8).padStart(3, "0") : ch;
  }).join("");
  const content = "BT /F1 11 Tf 14 TL 50 800 Td " + lines.map((l) => `(${esc(l)}) Tj T*`).join(" ") + " ET";
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${Buffer.byteLength(content, "latin1")} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"
  ];
  let out = "%PDF-1.4\n";
  const offs = objs.map((o, i) => { const at = Buffer.byteLength(out, "latin1"); out += `${i + 1} 0 obj\n${o}\nendobj\n`; return at; });
  const xref = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map((o) => String(o).padStart(10, "0") + " 00000 n \n").join("");
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}
