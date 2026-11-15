// Syntax-checks every script in the built page (the main script and each engine block).
const t = require('fs').readFileSync(process.argv[2], 'utf8');
let bad = 0, n = 0;
for (const m of t.matchAll(/<script(?: type="text\/x-engine" data-engine="([^"]+)")?>\n?([\s\S]*?)<\/script>/g)) {
  n++;
  try { new Function(m[2]); } catch (e) { bad++; console.log(`syntax error in ${m[1] || 'the page script'}: ${e.message}`); }
}
console.log(`${n} scripts checked, ${bad} with errors`);
process.exit(bad ? 1 : 0);
