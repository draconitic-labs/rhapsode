// @ts-check
/** How notation is read aloud. Add a case here whenever a reading is corrected. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { applyLexicon, loadLexicon, parseLexicon } from '../src/speech/lexicon.js';
import { mathSpeechReady, speakMath } from '../src/speech/math.js';
import { flatten, sentences } from '../src/speech/runs.js';
import { spokenMarker, spokenOf } from '../src/speech/spoken.js';

const text = (v) => /** @type {any} */ ([{ t: 'text', v, marks: [] }]);

test('mathematics is read in words', async () => {
  await mathSpeechReady();
  const cases = {
    'x^2': 'x squared',
    '\\frac{a}{b}': 'a over b',
    'y\'\' + p(t)y\' + q(t)y = g(t)': 'y double prime plus p of t y prime plus q of t y equals g of t',
    'y\'\'\'': 'y triple prime',
    '\\gamma^2 - 4mk': 'gamma squared minus 4 m k',
    'y(t_0) = y_0': 'y of t naught equals y naught',
    '\\ln x': 'natural log x',
    '\\boxed{E = mc^2} \\tag{1}': 'E equals m c squared',
    '\\partial f/\\partial y': 'the partial derivative of f with respect to y',
    '\\frac{\\partial u}{\\partial t} = k \\frac{\\partial^2 u}{\\partial x^2}':
      'the partial derivative of u with respect to t equals k the second partial derivative of u with respect to x',
    'dy/dt': 'd y over d t',
    '\\ddot{x}': 'x double dot',
    '\\bar{x}': 'x bar',
    '\\lim_{t\\to\\infty} y(t) = 0': 'the limit as t goes to infinity of y of t equals 0',
    'r = \\frac{-b \\pm \\sqrt{b^2-4ac}}{2a}': 'r equals negative b plus or minus the square root of b squared minus 4 a c, all over 2 a',
    '\\frac{1}{s^2+1}': '1 over s squared plus 1',
    '\\sum_{n=0}^{\\infty} a_n x^n': 'the sum from n equals 0 to infinity of a sub n x to the n',
    '10^{-3}': '10 to the negative 3',
    '\\nabla \\cdot \\vec{E} = \\frac{\\rho}{\\varepsilon_0}': 'the divergence of vector E equals rho over epsilon naught',
    '\\vec{a}\\times\\vec{b}': 'vector a cross vector b',
    '\\oint \\vec{B}\\cdot d\\vec{l} = \\mu_0 I': 'the contour integral of vector B dot d vector l equals mu naught I',
    'a \\cdot b': 'a times b',
    '\\hbar\\omega': 'h bar omega',
    '\\binom{n}{k}': 'n choose k',
    '\\mathbb{R}^n': 'R n',
    '90^\\circ': '90 degrees',
    '25\\,^\\circ\\mathrm{C}': '25 degrees Celsius',
    '\\Delta G^\\circ = -RT \\ln K': 'delta G naught equals negative R T natural log K',
    'v_0 = \\frac{V_{max}[S]}{K_M + [S]}': 'v naught equals V max the concentration of S, all over K sub M plus the concentration of S',
    '\\frac{d[P]}{dt} = k_{cat}[\\mathrm{ES}]': 'd the concentration of P over d t equals k cat the concentration of E S',
    '[0, 1]': 'the interval from 0 to 1',
    'pV = \\tfrac{2}{3} N \\langle \\tfrac12 mv^2 \\rangle': 'p V equals two thirds N the average of one half m v squared',
    'v_{\\mathrm{rms}} = \\sqrt{\\langle v^2\\rangle}': 'v rms equals the square root of the average of v squared',
    'E = hf': 'E equals h f',
    'h(t) = 2': 'h of t equals 2',
    'W[y_1, y_2] = y_1 y_2\' - y_1\' y_2': 'W of y 1 and y 2 equals y 1 y 2 prime minus y 1 prime y 2',
    'L[C_1 y_1 + C_2 y_2] = 0': 'L of C 1 y 1 plus C 2 y 2 equals 0',
    'y = \\underbrace{C_1 y_1 + C_2 y_2}_{y_c} + Y_p': 'y equals C 1 y 1 plus C 2 y 2 plus Y sub p',
    '\\omega_0 = \\sqrt{k/m}': 'omega naught equals the square root of k over m',
  };
  for (const [tex, want] of Object.entries(cases)) assert.equal(speakMath(tex), want, tex);
});

test('a continued reaction keeps the addition sign and separates an ion charge from the next reagent', async () => {
  await mathSpeechReady();
  const tex = String.raw`\begin{aligned}&\mathrm{ATP + glutamine}\\&\mathrm{\quad + glycine + NAD^+ + water}\end{aligned}`;
  assert.equal(speakMath(tex), 'ATP plus glutamine, plus glycine plus N A D plus, plus water');
});

test('brackets a listener cannot see are said', async () => {
  await mathSpeechReady();
  const cases = {
    'r(r-1)': 'r times the quantity r minus 1',
    '(p_0-p)^2': 'the quantity p naught minus p, squared',
    '(pc)^2+(mc^2)^2': 'the quantity p c, squared, plus the quantity m c squared, squared',
    '\\frac{h}{mc}(1-\\cos\\theta)': 'h over m c, times the quantity 1 minus cosine theta',
    '(x+1)(x-2)': 'the quantity x plus 1, times the quantity x minus 2',
    'e^{(a+b)t}': 'e to the quantity a plus b, times t',
    'R\\cos(\\omega t-\\delta)': 'R times the cosine of the quantity omega t minus delta',
    '|\\mathbf a-\\mathbf b|^2': 'the magnitude of vector a minus vector b, squared',
    '\\frac{MK^{n-1}|t-t_0|^n}{n!}': 'M K to the n minus 1, times the absolute value of t minus t naught, to the n, all over n factorial',
    '\\frac{1}{e^{hc/(\\lambda kT)}-1}': '1 over e to the h c over lambda k T, minus 1',
    'y(1-y)': 'y times the quantity 1 minus y',
    'u(x-ct)': 'u of x minus c t',
  };
  for (const [tex, want] of Object.entries(cases)) assert.equal(speakMath(tex), want, tex);
});

test('the word comma is never said', async () => {
  await mathSpeechReady();
  const cases = {
    "y'=f(t,y),\\qquad y(t_0)=y_0": 'y prime equals f of t and y; y of t naught equals y naught',
    'W(y_1,y_2)(t)': 'W of y 1 and y 2 at t',
    '\\min(a,b/M)': 'the minimum of a and b over M',
    '[a,b)': 'the half open interval from a to b',
    'y_1,y_2,\\dots,y_n': 'y 1, y 2, up to y sub n',
    '\\int_{t_0}^t f(s,\\phi(s))\\,ds': 'the integral from t naught to t of f of s and phi of s, d s',
  };
  for (const [tex, want] of Object.entries(cases)) assert.equal(speakMath(tex), want, tex);
});

test('notation from the sciences', async () => {
  await mathSpeechReady();
  const cases = {
    'p = h/\\lambda': 'p equals h over lambda',
    'E = hc/\\lambda': 'E equals h c over lambda',
    'k_BT': 'k B T',
    'T_{1/2}': 'T one half',
    'x^{2/3}': 'x to the two thirds power',
    't\\to 0^+': 't goes to 0 from the right',
    '\\langle \\psi|\\phi\\rangle': 'the inner product of psi and phi',
    'E_{\\rm tot}=mc^2': 'E tot equals m c squared',
    '\\mathbf E\\times\\mathbf B': 'vector E cross vector B',
    '\\mathcal{L}\\{f(t)\\}=F(s)': 'the Laplace transform of f of t equals F of s',
    '7\\%': '7 percent',
    "\\Delta G'^\\circ=-30.5\\ \\mathrm{kJ/mol}": 'delta G naught prime equals negative 30.5 kilojoules per mole',
    '\\mathrm{PRPP + glutamine + H_2O \\longrightarrow \\beta\\text{-}5\\text{-}phosphoribosylamine + PP_i}': 'PRPP plus glutamine plus H 2 O goes to beta-5-phosphoribosylamine plus PP i',
    'A=\\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}': 'A equals the matrix with rows, 1, 2; 3, 4',
    '\\begin{cases}1 & t<0\\\\ 0 & t\\ge 0\\end{cases}': '1 if t is less than 0; 0 if t is greater than or equal to 0',
  };
  for (const [tex, want] of Object.entries(cases)) assert.equal(speakMath(tex), want, tex);
});

test('units are read in words, and only where they are units', async () => {
  await mathSpeechReady();
  const cases = {
    '9.8\\ \\mathrm{m/s^2}': '9.8 meters per second squared',
    '1240\\ \\mathrm{eV\\cdot nm}': '1240 electron volt nanometers',
    '1\\ \\mathrm{eV}=1.602\\times10^{-19}\\ \\mathrm J': '1 electron volt equals 1.602 times 10 to the negative 19 joules',
    '4\\ \\mathrm{kJ\\,mol^{-1}}': '4 kilojoules per mole',
    'V_{\\mathrm{m}}': 'V sub m',
  };
  for (const [tex, want] of Object.entries(cases)) assert.equal(speakMath(tex), want, tex);
  assert.equal(spokenOf(text('It moves at 517 m/s at 300 K.')), 'It moves at 517 meters per second at 300 kelvin.');
  assert.equal(spokenOf(text('Damping (kg/s)')), 'Damping in kilograms per second');
  assert.equal(spokenOf(text('Time (s)')), 'Time in seconds');
  assert.equal(spokenOf(text('Speed (m/s) and mass (kg)')), 'Speed in meters per second and mass in kilograms');
  assert.equal(spokenOf(text('Case (m) of the rule, set foo (bar), result (s) here')), 'Case (m) of the rule, set foo (bar), result (s) here');
  assert.equal(spokenOf(text('R is 8.314 J/(mol·K) here')), 'R is 8.314 joules per mole kelvin here');
  assert.equal(spokenOf(text('500 nm light on a 3 nm film')), '500 nanometer light on a 3 nanometers film');
  assert.equal(spokenOf(text('in 5 C atoms, carbon 2 Mg')), 'in 5 C atoms, carbon 2 Mg');
  const runs = /** @type {any} */ ([{ t: 'math', v: 'E = 0.039', marks: [] }, { t: 'text', v: ' eV per molecule', marks: [] }]);
  assert.equal(spokenOf(runs), 'E equals 0.039 electron volts per molecule');
});

test('a voice pauses between the long terms of a long equation; a caption does not', async () => {
  await mathSpeechReady();
  const tex = "t^2y''+\\alpha ty'+\\beta y=0";
  assert.equal(speakMath(tex), 't squared y double prime plus alpha t y prime plus beta y equals 0');
  assert.equal(speakMath("p_e^2+m^2c^2=m^2c^2+(p_0-p)^2+2mc(p_0-p)", { phrased: true }),
    'p sub e squared, plus m squared c squared, equals m squared c squared, plus the quantity p naught minus p, squared, plus 2 m c times the quantity p naught minus p');
  assert.equal(speakMath(tex, { phrased: true }), 't squared y double prime, plus alpha t y prime, plus beta y equals 0');
  assert.equal(speakMath("y'' + p(t)y' + q(t)y = g(t)", { phrased: true }), 'y double prime, plus p of t times y prime, plus q of t times y, equals g of t');
  assert.equal(speakMath('E = mc^2', { phrased: true }), 'E equals m c squared');
});

test('prose symbols and abbreviations are spoken', () => {
  assert.equal(spokenOf(text('Use it, e.g. here.')), 'Use it, for example, here.');
  assert.equal(spokenOf(text('A → B')), 'A to B');
  assert.equal(spokenOf(text('pages 3–7')), 'pages 3 to 7');
  assert.equal(spokenOf(text('a 2-step method')), 'a 2-step method');
  assert.equal(spokenOf(text('vitamin B₁₂ and CO₂')), 'vitamin B 12 and CO 2');
  assert.equal(spokenOf(text('10⁻³ and x²')), '10 minus 3 and x 2');
});

test('chemists\u2019 and physicists\u2019 signs in prose are spoken', () => {
  assert.equal(spokenOf(text('the C1′–O bond and 5′-monophosphate')), 'the C1 prime O bond and 5 prime monophosphate');
  assert.equal(spokenOf(text('a C–N bond, the Rayleigh–Jeans law')), 'a C-N bond, the Rayleigh-Jeans law');
  assert.equal(spokenOf(text('a C4=N9 double bond (Figure 22–32, pp. 864–866)')), 'a C4 N9 double bond (Figure 22-32, pages 864 to 866)');
  assert.equal(spokenOf(text('re-forms C=O at +2, not −1')), 're-forms C double bond O at plus 2, not minus 1');
  assert.equal(spokenOf(text('5-phospho-α-D-ribosyl')), '5-phospho-alpha-D-ribosyl');
  assert.equal(spokenOf(text('see §3; leaves as Mg·PPᵢ')), 'see Section 3; leaves as Mg PP i');
});

test('a condition on a symbol reads as one', async () => {
  await mathSpeechReady();
  const runs = /** @type {any} */ ([{ t: 'text', v: 'It holds for all ', marks: [] }, { t: 'math', v: 't \\ge 0', marks: [] }, { t: 'text', v: '.', marks: [] }]);
  assert.equal(spokenOf(runs), 'It holds for all t greater than or equal to 0.');
});

test('a hyphenated suffix stays joined to the maths before it', async () => {
  await mathSpeechReady();
  const runs = /** @type {any} */ ([{ t: 'text', v: 'along the ', marks: [] }, { t: 'math', v: 't', marks: [] }, { t: 'text', v: '-axis.', marks: [] }]);
  assert.equal(spokenOf(runs), 'along the t-axis.');
});

test('list numbers are read as words', () => {
  assert.equal(spokenMarker('3.'), 'Three.');
  assert.equal(spokenMarker('12)'), 'Twelve.');
  assert.equal(spokenMarker('-'), '');
});

test('sentences split at full stops but not at abbreviations or inside maths', () => {
  const runs = flatten(/** @type {any} */ ([
    { t: 'text', v: 'See Fig. 2 for details. It works, i.e. it converges. Take ' },
    { t: 'math', tex: 'x = 1.5' },
    { t: 'text', v: ' here. Done.' },
  ]));
  const out = sentences(runs).map((s) => s.map((r) => (r.t === 'math' ? `$${r.v}$` : r.v)).join('').trim());
  assert.deepEqual(out, ['See Fig. 2 for details.', 'It works, i.e. it converges.', 'Take $x = 1.5$ here.', 'Done.']);
  const cut = (v) => sentences(flatten(text(v))).map((s) => s.map((r) => r.v).join(''));
  assert.deepEqual(cut('It is 517 m/s at 300 K. A hydrogen molecule is faster.'), ['It is 517 m/s at 300 K.', 'A hydrogen molecule is faster.']);
  assert.deepEqual(cut('(2015 IV Q6, p. 4.) Then J. Smith wrote it.'), ['(2015 IV Q6, p. 4.)', 'Then J. Smith wrote it.']);
  assert.deepEqual(cut('It passes through P. The slope is 2.'), ['It passes through P.', 'The slope is 2.']);
});

test('a lexicon respells whole words and applies patterns', () => {
  const lexicon = parseLexicon('# names\nEuler\tOiler\n/(\\w)-(\\w)/\t$1 $2\n');
  assert.equal(applyLexicon("Euler's method and Eulerian paths", lexicon), "Oiler's method and Eulerian paths");
  assert.equal(applyLexicon('second-order', lexicon), 'second order');
});

test('a table of two columns reads as terms and what they mean', async () => {
  const { ingestText } = await import('../src/ingest/markdown.js');
  const { buildScript } = await import('../src/speech/script.js');
  const doc = await ingestText('| Term | Meaning |\n|---|---|\n| Mode | a pattern of motion |\n| Node | a point at rest |\n\n| $t$ | $y$ |\n|---|---|\n| 0 | 1 |\n| 1 | 4 |\n', '/tmp/x.md');
  assert.deepEqual((await buildScript(doc)).utterances.map((u) => u.spoken), ['Term: Mode; Meaning: a pattern of motion.', 'Node: a point at rest.', 't: 0; y: 1.', 't: 1; y: 4.']);
});

test('a web address is said as its site', async () => {
  const { ingestText } = await import('../src/ingest/markdown.js');
  const { buildScript } = await import('../src/speech/script.js');
  const doc = await ingestText('The slides are at https://www.example.org/a/b_c?d=1 and the notes (https://notes.example.org/x). The code is at https://example.com/z.\n', '/tmp/x.md');
  assert.deepEqual((await buildScript(doc)).utterances.map((u) => u.spoken), ['The slides are at example.org and the notes (notes.example.org).', 'The code is at example.com.']);
});

test('section marks, the end of a proof, and a minus sign against a number are read or left out', () => {
  assert.equal(spokenOf([{ t: 'text', v: 'See §§4.1 and 4.7, then §5.' }]), 'See Sections 4.1 and 4.7, then Section 5.');
  assert.equal(spokenOf([{ t: 'text', v: 'So m equals n. ∎' }]), 'So m equals n.');
  assert.equal(spokenOf([{ t: 'text', v: 'charges −1/−3' }]), 'charges minus 1/ minus 3');
});
