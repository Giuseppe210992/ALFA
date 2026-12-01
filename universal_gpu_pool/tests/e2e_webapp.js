// Test end-to-end della webapp come la userebbe una persona (richiede Playwright per Node).
//
//   node tests/e2e_webapp.js <cartella_progetto> <cartella_screenshot>
//
// 1. avvia un finto provider OpenAI e `python run_webapp.py` in una copia pulita del progetto
// 2. apre il link stampato nel terminale (login automatico)
// 3. collega un account dal pannello «Account e chiavi», preme Salva (→ Prova automatica)
// 4. fa una domanda, poi un batch, scarica il CSV, e controlla i risultati
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const proj = path.resolve(process.argv[2] || path.join(__dirname, '..'));
const shots = path.resolve(process.argv[3] || path.join(proj, 'e2e_screens'));
fs.mkdirSync(shots, { recursive: true });

function startProc(cmd, args, opts, readyRe) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { ...opts, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const t = setTimeout(() => reject(new Error('timeout avvio ' + args.join(' ') + '\n' + out)), 20000);
    const on = d => {
      out += d.toString();
      const m = out.match(readyRe);
      if (m) { clearTimeout(t); resolve({ p, m, out: () => out }); }
    };
    p.stdout.on('data', on); p.stderr.on('data', on);
    p.on('exit', c => { clearTimeout(t); reject(new Error(`processo uscito (${c}):\n${out}`)); });
  });
}

let pub = null;
const assert = (c, m) => { if (!c) throw new Error('ASSERT: ' + m); console.log('  ✓ ' + m); };

(async () => {
  const env = { ...process.env, PYTHONUNBUFFERED: '1' };
  delete env.HTTP_PROXY; delete env.http_proxy;
  const fake = await startProc('python3', ['-m', 'tests.fake_openai', '0'], { cwd: proj, env }, /http:\/\/127\.0\.0\.1:(\d+)\/v1/);
  // la porta 0 non è utile qui: rilancio su una porta nota
  fake.p.kill();
  const fport = 18000 + Math.floor(Math.random() * 1000);
  const planFile = path.join(proj, 'e2e_plan.json');
  fs.writeFileSync(planFile, JSON.stringify({
    title: 'Demo App', summary: 'Ripete un testo e lo salva in un file.', gpu: false, setup: ['echo installazione-ok'],
    run: 'python app.py --text {testo} --repeat {ripetizioni} --input {file} --out {OUT}',
    inputs: [{ key: 'testo', label: 'Testo da ripetere', type: 'text', required: true },
             { key: 'ripetizioni', label: 'Quante volte', type: 'number', default: '2', required: false },
             { key: 'file', label: 'File di dati', type: 'url', required: true }],
    outputs: [], timeout_min: 5 }));
  const fake2 = await startProc('python3', ['-m', 'tests.fake_openai', String(fport)], { cwd: proj, env: { ...env, FAKE_PLAN_JSON: planFile } }, /fake OpenAI su (\S+)/);
  const fakeUrl = fake2.m[1];

  const kport = 19000 + Math.floor(Math.random() * 500), gport = 19600 + Math.floor(Math.random() * 300);
  const ghDir = path.join(proj, 'e2e_gh');
  const fkag = await startProc('python3', ['-m', 'tests.fake_kaggle', String(kport)], { cwd: proj, env }, /fake Kaggle su (\S+)/);
  const fgh = await startProc('python3', ['-m', 'tests.fake_github', String(gport), ghDir], { cwd: proj, env }, /fake GitHub (\{.*\})/);
  Object.assign(env, JSON.parse(fgh.m[1]), { GPOOL_KAGGLE_API: fkag.m[1] });
  const app = await startProc('python3', ['run_webapp.py', '--no-browser'], { cwd: proj, env }, /Apri:\s+(http:\/\/\S+)/);
  const loginUrl = app.m[1];
  const baseUrl = loginUrl.replace(/\/#t=.*/, '');
  console.log('webapp:', loginUrl.replace(/#t=.*/, '#t=***'));

  const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true, permissions: ['camera'] });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  // i 400 sono risposte volute (token/link sbagliati inseriti dal test): la webapp li mostra come messaggio
  page.on('console', m => { if (m.type() === 'error' && !/status of 400/.test(m.text())) errors.push(m.text()); });
  try {
    // 1. login automatico dal link del terminale
    await page.goto(loginUrl);
    await page.waitForSelector('#view-app:not(.hide)', { timeout: 10000 });
    // App installabile: manifest collegato; un finto «beforeinstallprompt» mostra il banner e il clic chiama prompt()
    assert(await page.locator('link[rel=manifest]').count() === 1, 'PWA: manifest collegato alla pagina');
    await page.evaluate(() => {
      window.__prompted = false;
      const ev = new Event('beforeinstallprompt'); ev.prompt = () => { window.__prompted = true; return Promise.resolve(); };
      window.dispatchEvent(ev);
    });
    await page.waitForSelector('#install-banner:not(.hide)');
    await page.click('#btn-install');
    assert(await page.evaluate(() => window.__prompted) === true, 'PWA: «Installa» apre il prompt del browser');
    await page.waitForSelector('#install-banner.hide', { state: 'attached' });
    assert(!page.url().includes('#t='), 'il token viene tolto dalla barra degli indirizzi');
    await page.waitForSelector('#conn-txt:has-text("Connesso")');
    // 2. senza account: il pannello si apre da solo
    await page.waitForSelector('#accounts-card:not(.hide)', { timeout: 10000 });
    assert(await page.locator('.prov').count() >= 6, 'pannello account con i provider gratuiti');
    await page.screenshot({ path: path.join(shots, '1_primo_avvio_account.png'), fullPage: true });

    // 3. chiave sbagliata → errore chiaro
    const custom = page.locator('.prov[data-name="custom"]');
    await custom.locator('[data-f=base_url]').first().fill(fakeUrl);
    await custom.locator('[data-k=key]').fill('bad');
    await custom.locator('[data-a=save]').click();
    await page.waitForSelector('.prov[data-name="custom"] .out.bad', { timeout: 15000 });
    const badTxt = await page.locator('.prov[data-name="custom"] .out').textContent();
    assert(/401/.test(badTxt), 'chiave non valida segnalata: ' + badTxt.trim().slice(0, 80));

    // 4. chiave giusta → Prova automatica OK
    await page.locator('.prov[data-name="custom"] [data-k=key]').fill('good');
    await page.locator('.prov[data-name="custom"] [data-a=save]').click();
    await page.waitForSelector('.prov[data-name="custom"] .out.ok', { timeout: 15000 });
    const okTxt = await page.locator('.prov[data-name="custom"] .out').textContent();
    assert(/Funziona/.test(okTxt), 'pulsante Prova: ' + okTxt.trim().slice(0, 60));
    await page.screenshot({ path: path.join(shots, '2_account_collegato.png'), fullPage: true });
    const secrets = fs.readFileSync(path.join(proj, 'config', 'secrets.env'), 'utf8');
    assert(/CUSTOM_API_KEY=good/.test(secrets), 'chiave salvata in config/secrets.env');
    await page.click('#btn-accounts-close');
    await page.waitForTimeout(300);
    assert(await page.locator('#onboard').isHidden(), 'avviso «collega un account» sparito');

    // Chat con memoria: è la schermata di partenza; la risposta arriva a pezzi e la conversazione si ricorda
    assert(await page.locator('#tab-chat').isVisible() && await page.locator('#tab-tools').isHidden(), 'Chat: è la schermata di partenza');
    await page.fill('#chat-input', 'ciao chat');
    await page.click('#chat-send');
    await page.waitForFunction(() => /OK: ciao chat fine/.test(document.querySelector('#chat-log').textContent), null, { timeout: 15000 });
    await page.fill('#chat-input', 'seconda domanda');
    await page.click('#chat-send');
    await page.waitForFunction(() => /OK: seconda domanda fine/.test(document.querySelector('#chat-log').textContent), null, { timeout: 15000 });
    assert(await page.locator('#chat-log .msg.user').count() === 2 && await page.locator('#chat-log .msg.bot').count() === 2, 'Chat: due domande e due risposte nella stessa conversazione');
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('pool_chats'))[0].messages.length);
    assert(saved === 4, 'Chat: la conversazione resta nel browser (' + saved + ' messaggi)');
    await page.click('#chat-new');
    assert(await page.locator('#chat-log .chat-empty').isVisible(), 'Chat: «Nuova» riparte da una chat vuota');
    assert(await page.locator('#chat-hist option').count() === 2, 'Chat: la chat precedente è nell\'elenco');
    await page.screenshot({ path: path.join(shots, '2b_chat.png'), fullPage: true });
    // Agente: la scheda funziona e un errore del modello (il finto servizio non risponde in JSON) è spiegato in italiano
    await page.click('#tabs [data-tab=agent]');
    assert(await page.locator('#tab-agent').isVisible() && await page.locator('#tab-chat').isHidden(), 'Agente: scheda raggiungibile');
    await page.fill('#agent-goal', 'Fai una cosa molto semplice per me');
    await page.click('#agent-run');
    await page.waitForSelector('#agent-log .st.bad', { timeout: 25000 });
    const agErr = await page.locator('#agent-log .st.bad').first().textContent();
    assert(/formato giusto/.test(agErr), 'Agente: errore del modello mostrato in modo comprensibile');
    assert(await page.locator('#agent-run').isVisible() && await page.locator('#agent-stop').isHidden(), 'Agente: «Avvia» torna disponibile');
    await page.screenshot({ path: path.join(shots, '2c_agente.png'), fullPage: true });
    await page.click('#tabs [data-tab=tools]');
    assert(await page.locator('#tab-tools').isVisible(), 'Strumenti: scheda raggiungibile');

    // 5. domanda
    await page.click('[data-mode=chat]');
    await page.click('#btn-next1');
    await page.fill('#chat-text', 'Spiega un MoE in una frase');
    await page.click('#btn-next2');
    await page.click('#btn-run');
    await page.waitForSelector('#results .res .body', { timeout: 20000 });
    const ans = await page.locator('#results .res .body').first().textContent();
    assert(ans.includes('OK: Spiega un MoE in una frase'), 'risposta mostrata: ' + ans.slice(0, 50));
    await page.waitForSelector('#jobs .tag.ok');
    await page.screenshot({ path: path.join(shots, '3_risposta.png'), fullPage: true });

    // 6. batch
    await page.click('[data-mode=batch]');
    await page.click('#btn-next1');
    await page.fill('#batch-instr', 'Sentiment in una parola');
    await page.fill('#batch-lines', 'Ottimo prodotto\nPessimo servizio\nNella media\nLo ricomprerei\nMai più');
    await page.click('#btn-next2');
    assert((await page.locator('#summary').textContent()).includes('5 elementi'), 'riepilogo batch: 5 elementi');
    await page.click('#btn-run');
    await page.waitForFunction(() => document.querySelectorAll('#results .res').length === 5, null, { timeout: 30000 });
    const texts = await page.locator('#results .res .body').allTextContents();
    assert(texts[1].includes('Pessimo servizio'), 'batch: 5 risultati in ordine');
    assert((await page.locator('#results .res').first().textContent()).includes('Ottimo prodotto'), 'testo originale accanto alla risposta');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btn-dl-csv')]);
    const csv = fs.readFileSync(await dl.path(), 'utf8');
    assert(csv.split('\r\n').length === 6 && csv.includes('Mai più'), 'download CSV corretto');
    await page.screenshot({ path: path.join(shots, '4_batch.png'), fullPage: true });

    // 6b. ricostruzione 3D: modo dedicato, avviso senza GPU, job in coda, poi nodo GPU -> file scaricabili
    await page.click('[data-mode="3d"]');
    await page.click('#btn-next1');
    await page.fill('#d3-url', 'non-un-link');
    await page.click('#btn-next2');
    assert(await page.locator('#wiz-2').isVisible(), '3D: link non valido bloccato nel passo 2');
    await page.fill('#d3-url', 'https://esempio.org/stanza.mp4');
    await page.click('#btn-next2');
    assert((await page.locator('#summary').textContent()).includes('Non hai ancora collegato Kaggle'), '3D: avviso «Kaggle non collegato» nel riepilogo');
    await page.screenshot({ path: path.join(shots, '6_3d_riepilogo.png'), fullPage: true });
    await page.click('#btn-back3');            // si torna al passo 2 (dove c'è il modulo)
    // trascinare uno ZIP dal computer nel modo 3D
    const zipPath = path.join(proj, 'e2e_foto.zip');
    require('child_process').execFileSync('python3', ['-c', `import zipfile; z=zipfile.ZipFile(${JSON.stringify(zipPath)},'w'); [z.writestr('s/%d.jpg'%i,b'x') for i in range(3)]; z.close()`]);
    await page.fill('#d3-url', '');
    await page.locator('#d3-drop input[type=file]').setInputFiles(zipPath);
    await page.waitForSelector('#d3-drop .done:not(.hide)', { timeout: 15000 });
    assert((await page.locator('#d3-drop .done').textContent()).includes('e2e_foto.zip'), '3D: file ZIP caricato dal computer (zona «trascina qui»)');
    assert(await page.locator('#d3-kind').inputValue() === 'images', '3D: uno ZIP imposta da solo «ZIP di foto»');
    await page.click('#btn-next2');
    assert((await page.locator('#summary').textContent()).includes('e2e_foto.zip'), '3D: il riepilogo mostra il file caricato (senza link)');
    await page.click('#btn-back3');
    await page.click('#d3-drop .x');
    assert(await page.locator('#d3-drop .done').isHidden(), '3D: il file si può rimuovere');

    // 3D dal vivo: fotocamera dentro la pagina (la finta di Chromium), foto a raffica → ZIP creato nel browser
    const pyZip = code => require('child_process').execFileSync('python3', ['-c', code], { cwd: proj }).toString().trim();
    const lastUpload = pat => `import glob,os;fs=sorted(glob.glob('gpu_pool_store/uploads/*/${pat}'),key=os.path.getmtime);print(fs[-1] if fs else '')`;
    await page.click('#d3-cam-photo');
    await page.waitForSelector('#cam-modal:not(.hide)');
    await page.waitForFunction(() => document.querySelector('#cam-view').videoWidth > 0, null, { timeout: 15000 });
    assert(await page.locator('#cam-done').isDisabled(), 'Fotocamera: con meno di 3 foto «Fatto» è disattivato');
    for (let i = 0; i < 5; i++) { await page.click('#cam-shutter'); await page.waitForTimeout(250); }
    assert((await page.locator('#cam-status').textContent()).includes('5 foto'), 'Fotocamera: il contatore mostra 5 foto');
    await page.check('#cam-auto');
    await page.waitForFunction(() => /^(\d+) foto/.test(document.querySelector('#cam-status').textContent) && parseInt(document.querySelector('#cam-status').textContent) >= 7, null, { timeout: 8000 });
    await page.uncheck('#cam-auto');
    await page.screenshot({ path: path.join(shots, '12_fotocamera.png') });
    await page.click('#cam-done');
    await page.waitForSelector('#d3-drop .done:not(.hide)', { timeout: 20000 });
    const zname = await page.locator('#d3-drop .done').textContent();
    assert(/foto-live-\d{8}-\d{6}\.zip/.test(zname), 'Fotocamera: le foto diventano da sole uno ZIP caricato: ' + zname.trim().slice(0, 40));
    assert(await page.locator('#d3-kind').inputValue() === 'images' && await page.locator('#cam-modal').isHidden(), 'Fotocamera: la finestra si chiude e il tipo diventa «ZIP di foto»');
    const zp = pyZip(lastUpload('foto-live-*.zip'));
    const zinfo = pyZip(`import zipfile;z=zipfile.ZipFile('${zp}');assert z.testzip() is None;n=z.namelist();print(len(n), all(z.read(x)[:2]==b'\\xff\\xd8' for x in n), n[0])`);
    assert(/^(\d+) True foto_0001\.jpg$/.test(zinfo) && parseInt(zinfo) >= 7, 'Fotocamera: lo ZIP creato nel browser è valido e contiene solo JPEG (' + zinfo + ')');
    await page.click('#d3-drop .x');

    // video registrato sul momento
    await page.click('#d3-cam-video');
    await page.waitForFunction(() => document.querySelector('#cam-view').videoWidth > 0, null, { timeout: 15000 });
    await page.click('#cam-shutter');
    await page.waitForFunction(() => document.querySelector('#cam-status').textContent.includes('REC'), null, { timeout: 5000 });
    await page.waitForTimeout(2200);
    await page.click('#cam-shutter');
    await page.waitForSelector('#cam-play:not(.hide)', { timeout: 10000 });
    assert(await page.locator('#cam-done').isEnabled(), 'Video: dopo l\'arresto compare l\'anteprima e «Usa il video» si attiva');
    await page.click('#cam-done');
    await page.waitForSelector('#d3-drop .done:not(.hide)', { timeout: 20000 });
    assert(/video-live-\d{8}-\d{6}\.(webm|mp4)/.test(await page.locator('#d3-drop .done').textContent()), 'Video: registrato dentro la pagina e caricato');
    const vp = pyZip(lastUpload('video-live-*'));
    const vhead = pyZip(`d=open('${vp}','rb').read(64);print(len(open('${vp}','rb').read()), 'webm' if d[:4]==b'\\x1aE\\xdf\\xa3' else ('mp4' if d[4:8]==b'ftyp' else 'ignoto'))`);
    assert(/^\d+ (webm|mp4)$/.test(vhead) && parseInt(vhead) > 2000, 'Video: il file sul server è un vero video (' + vhead + ')');
    assert(await page.locator('#d3-kind').inputValue() === 'video', 'Video: il tipo diventa «Un video»');
    await page.click('#d3-drop .x');

    // più foto scelte insieme dalla galleria → un solo ZIP
    const pics = [1, 2, 3].map(i => { const f = path.join(proj, `e2e_gal_${i}.jpg`); fs.writeFileSync(f, Buffer.from([0xff, 0xd8, 0xff, 0xe0, i, 0, 0, 0, 0xff, 0xd9])); return f; });
    await page.locator('#d3-drop input[type=file]').setInputFiles(pics);
    await page.waitForSelector('#d3-drop .done:not(.hide)', { timeout: 15000 });
    const gz = pyZip(lastUpload('foto-*.zip'));
    const ginfo = pyZip(`import zipfile;z=zipfile.ZipFile('${gz}');assert z.testzip() is None;print(len(z.namelist()), z.namelist()[0])`);
    assert(/^3 0001_e2e_gal_1\.jpg$/.test(ginfo), 'Galleria: 3 foto scelte insieme diventano uno ZIP ordinato (' + ginfo + ')');
    await page.click('#d3-drop .x');
    pics.forEach(f => fs.unlinkSync(f));

    // senza fotocamera nel browser (indirizzo non sicuro): spiegazione + si usa l'app Fotocamera del telefono
    const ctxN = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await ctxN.addInitScript(() => { try { localStorage.setItem('pool_tab', 'tools'); } catch (e) {} });
    await ctxN.addInitScript(() => { Object.defineProperty(navigator, 'mediaDevices', { value: undefined }); });
    const pn = await ctxN.newPage();
    await pn.goto(loginUrl);
    await pn.waitForSelector('#view-app:not(.hide)', { timeout: 15000 });
    await pn.click('[data-mode="3d"]'); await pn.click('#btn-next1');
    assert((await pn.locator('#d3-live-note').textContent()).includes('sicuro'), 'Fotocamera: senza accesso alla fotocamera il browser spiega perché e passa all\'app Fotocamera');
    const [chooser] = await Promise.all([pn.waitForEvent('filechooser'), pn.click('#d3-cam-video')]);
    assert(chooser.isMultiple() === false, 'Fotocamera: il pulsante «Filma ora» apre la scelta/ripresa di un solo video');
    await ctxN.close();
    await page.click('#btn-back2');
    // lavoro 3D "vero" via modalità esperta, con il finto repository di test
    const photos = path.join(proj, 'e2e_photos');
    fs.mkdirSync(photos, { recursive: true });
    for (let i = 0; i < 4; i++) fs.writeFileSync(path.join(photos, `00${i}.png`), 'fake' + i);
    await page.click('[data-mode=advanced]');
    await page.click('#btn-next1');
    await page.selectOption('#adv-adapter', 'lingbot_map');
    await page.fill('#adv-params', JSON.stringify({ title: '3D e2e', options: {
      repo_dir: path.join(proj, 'tests', 'stub_lingbot'), model_path: path.join(proj, 'config', 'pool_config.yaml'),
      require_gpu: false, check_deps: false } }));
    await page.fill('#adv-items', JSON.stringify([{ id: 'stanza', images: photos }]));
    await page.click('#btn-next2');
    await page.click('#btn-run');
    await page.waitForSelector('#jobs .job:first-child .tag:has-text("in coda")', { timeout: 15000 });
    assert(true, '3D: senza nodo GPU il lavoro resta «in coda»');
    const gpu = spawn('python3', ['-c', `
import sys; sys.path.insert(0,'.')
from core.config import load_config; from core.state_store import open_store; from worker.worker_daemon import Worker
cfg = load_config('config/pool_config.yaml')
Worker('${baseUrl}', cfg['token'], open_store(cfg), name='gpu-e2e', poll=0.3, hb=1, verbose=False).run()
`], { cwd: proj, env, stdio: 'ignore' });
    try {
      await page.waitForSelector('#jobs .job:first-child .tag.ok', { timeout: 90000 });
      await page.click('#jobs .job:first-child');
      await page.waitForSelector('#filebtns button', { timeout: 15000 });
      const labels = await page.locator('#filebtns button').allTextContents();
      assert(labels.some(l => l.includes('camera_poses.json')) && labels.some(l => l.includes('predictions.npz')), '3D: pulsanti di download: ' + labels.map(l => l.replace('⬇ ', '').split(' ')[0]).join(', '));
      const [dl3] = await Promise.all([page.waitForEvent('download'), page.locator('#filebtns button', { hasText: 'camera_poses.json' }).click()]);
      const poses = JSON.parse(fs.readFileSync(await dl3.path(), 'utf8'));
      assert(poses.frames.length === 4 && dl3.suggestedFilename() === 'camera_poses.json', '3D: file scaricato dal browser (4 pose)');
      await page.screenshot({ path: path.join(shots, '7_3d_risultati.png'), fullPage: true });
    } finally { gpu.kill(); }

    // 6c. account GPU (Kaggle) dal pannello, poi «Programma da GitHub» senza scrivere una riga di codice
    await page.click('#btn-accounts');
    await page.waitForSelector('#kaggle-box');
    assert(await page.locator('#kg-steps').isVisible(), 'GPU: istruzioni passo-passo visibili finché Kaggle non è collegato');
    assert((await page.locator('#kaggle-box').textContent()).includes('kaggle.com/settings/api'), 'GPU: link alla pagina dei token');
    assert((await page.locator('.prov', { hasText: 'Google Colab' }).textContent()).includes('non collegabile'), 'GPU: Colab spiegato onestamente');
    await page.fill('#kg-token', 'token-sbagliato');
    await page.click('#kg-save');
    await page.waitForSelector('#kg-out.bad');
    assert((await page.locator('#kg-out').textContent()).includes('non valido'), 'GPU: token sbagliato → messaggio chiaro');
    await page.fill('#kg-token', 'good-token');
    await page.click('#kg-save');
    await page.waitForSelector('#kg-out.ok');
    assert((await page.locator('#kg-out').textContent()).includes('tester'), 'GPU: collegato come «tester»');
    assert((await page.locator('#kg-quota').textContent()).includes('28'), 'GPU: ore GPU rimaste mostrate (28 h)');
    assert(await page.locator('#kg-steps').isHidden(), 'GPU: istruzioni nascoste dopo il collegamento');
    await page.screenshot({ path: path.join(shots, '8_gpu_kaggle.png'), fullPage: true });
    // l'IA risponde con il piano (chiave speciale del finto provider)
    await page.locator('.prov[data-name="custom"] [data-k=key]').fill('plan');
    await page.locator('.prov[data-name="custom"] [data-a=save]').click();
    await page.waitForSelector('.prov[data-name="custom"] .out.ok');
    await page.click('#btn-accounts-close');

    await page.click('[data-mode=repo]');
    await page.click('#btn-next1');
    await page.fill('#repo-url', 'non-un-link');
    await page.click('#btn-analyze');
    await page.waitForSelector('#repo-status.err');
    assert(true, 'GitHub: link non valido → errore comprensibile: ' + (await page.locator('#repo-status').textContent()).slice(0, 60));
    await page.fill('#repo-url', 'https://github.com/o/demo');
    await page.click('#btn-analyze');
    await page.waitForSelector('#repo-plan:not(.hide)', { timeout: 30000 });
    assert((await page.locator('#rp-src').textContent()).includes('IA'), 'GitHub: analisi con IA');
    assert((await page.locator('#rp-summary').textContent()).includes('Ripete un testo'), 'GitHub: spiegazione in italiano');
    assert(await page.locator('#rpi-testo').isVisible() && await page.locator('#rpi-ripetizioni').isVisible(), 'GitHub: il modulo dei campi si genera da solo');
    await page.screenshot({ path: path.join(shots, '9_repo_analisi.png'), fullPage: true });
    await page.click('#btn-next2');
    assert(await page.locator('#wiz-2').isVisible(), 'GitHub: campo obbligatorio vuoto blocca il passo successivo');
    await page.fill('#rpi-testo', 'ciao dal browser');
    await page.fill('#rpi-ripetizioni', '3');
    await page.click('#btn-next2');
    assert(await page.locator('#wiz-2').isVisible(), 'GitHub: il file obbligatorio mancante blocca il passo successivo');
    const dataFile = path.join(proj, 'e2e_dati.txt');
    fs.writeFileSync(dataFile, 'uno\ndue\ntre\n');
    await page.locator('#drop-rpi-file input[type=file]').setInputFiles(dataFile);
    await page.waitForSelector('#drop-rpi-file .done:not(.hide)', { timeout: 15000 });
    assert((await page.locator('#drop-rpi-file .done').textContent()).includes('e2e_dati.txt'), 'GitHub: file caricato dal computer nel campo «File di dati»');
    await page.click('#btn-next2');
    const sum = await page.locator('#summary').textContent();
    assert(sum.includes('o/demo') && sum.includes('ciao dal browser') && sum.includes('e2e_dati.txt') && sum.includes('Kaggle'), 'GitHub: riepilogo con progetto, valori e Kaggle');
    await page.click('#btn-run');
    await page.waitForSelector('#jobs .job:first-child .tag.ok', { timeout: 90000 });
    await page.waitForFunction(() => document.querySelector('#results').textContent.includes('Completato in'), null, { timeout: 30000 });
    assert(true, 'GitHub: risultato «Completato» mostrato nel pannello Risultati');
    const [dl4] = await Promise.all([page.waitForEvent('download'), page.locator('#filebtns button', { hasText: 'result.txt' }).click()]);
    assert(fs.readFileSync(await dl4.path(), 'utf8') === 'ciao dal browser\nciao dal browser\nciao dal browser\nrighe nel file di input: 3\n', 'GitHub: il file trascinato dal PC è arrivato al programma (3 righe) e il risultato si scarica');
    await page.screenshot({ path: path.join(shots, '10_repo_risultato.png'), fullPage: true });

    // 6d. pannello «Telefono»: senza --lan spiega come avviarlo
    await page.click('#btn-phone');
    await page.waitForSelector('#phone-card:not(.hide)');
    await page.waitForFunction(() => document.querySelector('#phone-body').textContent.includes('avvia-telefono.bat'));
    assert(true, 'Telefono: senza --lan il pannello spiega di avviare avvia-telefono.bat');
    await page.locator('#phone-card summary').click();
    await page.click('#secret-gen');
    const sec = await page.locator('#secret-out').inputValue();
    assert(/^[A-HJ-NP-Za-km-z2-9]{40}$/.test(sec), 'Telefono: genera un codice segreto casuale di 40 caratteri senza simboli ambigui');
    await page.click('#secret-gen');
    assert((await page.locator('#secret-out').inputValue()) !== sec, 'Telefono: ogni codice generato è diverso');
    await page.click('#btn-phone-close');

    // 7. ricarica pagina: resta autenticato
    await page.reload();
    await page.waitForSelector('#conn-txt:has-text("Connesso")');
    assert(await page.locator('#jobs .job').count() >= 2, 'dopo il ricaricamento i lavori sono ancora lì');

    // 8. vista mobile
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    assert(!overflow, 'nessuno scroll orizzontale su telefono');
    await page.screenshot({ path: path.join(shots, '5_mobile.png'), fullPage: true });

    assert(errors.length === 0, 'nessun errore JavaScript in console' + (errors.length ? ': ' + errors.join(' | ') : ''));

    // 9. token sbagliato → schermata di login
    await page.evaluate(() => localStorage.setItem('pooltok', 'sbagliato'));
    await page.reload();
    await page.waitForSelector('#view-login:not(.hide)');
    assert(true, 'token sbagliato → richiesta login');

    // 10. copia in cloud: si attiva da sola, il telefono ricorda i segreti, il server si riavvia e tutto si ricollega
    const cport = 20000 + Math.floor(Math.random() * 900);
    const pubEnv = { ...env, GPOOL_PUBLIC: '1' }; delete pubEnv.GPOOL_TOKEN;
    const startPub = () => startProc('python3', ['run_webapp.py', '--port', String(cport), '--no-browser'], { cwd: proj, env: pubEnv }, /Server pubblico in ascolto su (http:\/\/\S+?)\/ /);
    pub = await startPub();
    const pubUrl = `http://127.0.0.1:${cport}`;
    const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await ctx2.addInitScript(() => { try { localStorage.setItem('pool_tab', 'tools'); } catch (e) {} });
    const ph = await ctx2.newPage();
    await ph.goto(pubUrl + '/');
    await ph.waitForSelector('#view-app:not(.hide)', { timeout: 15000 });
    assert(true, 'Cloud: aprendo l\'indirizzo nuovo, l\'istanza si attiva da sola (nessuna password da inventare)');
    await ph.waitForSelector('#accounts-card:not(.hide)', { timeout: 15000 });
    assert(await ph.locator('#pub-note').isVisible(), 'Cloud: avviso «il telefono ricorda token e chiavi»');
    await ph.fill('#kg-token', 'good-token');
    await ph.click('#kg-save');
    await ph.waitForSelector('#kg-out.ok', { timeout: 15000 });
    assert((await ph.evaluate(() => localStorage.getItem('pool_restore') || '')).includes('good-token'), 'Cloud: il telefono ha memorizzato il token Kaggle');
    await ph.screenshot({ path: path.join(shots, '11_cloud_attivata.png'), fullPage: true });
    pub.p.kill(); await new Promise(r => setTimeout(r, 800));            // «il server gratuito si riavvia e dimentica tutto»
    pub = await startPub();
    await ph.reload();
    await ph.waitForSelector('#view-app:not(.hide)', { timeout: 15000 });
    await ph.waitForFunction(() => { const e = document.querySelector('#kg-status'); return e && e.textContent.includes('Collegato'); }, null, { timeout: 20000 });
    assert(true, 'Cloud: dopo il riavvio del server il telefono ha riattivato l\'istanza e ricollegato Kaggle da solo');
    const ctx3 = await browser.newContext();
    await ctx3.addInitScript(() => { try { localStorage.setItem('pool_tab', 'tools'); } catch (e) {} });
    const other = await ctx3.newPage();
    await other.goto(pubUrl + '/');
    await other.waitForSelector('#view-login:not(.hide)', { timeout: 15000 });
    assert(await other.locator('#login-claimed').isVisible(), 'Cloud: un altro dispositivo senza il codice non entra e riceve una spiegazione');
    await ph.click('#btn-phone');
    const link = await ph.locator('#phone-link').inputValue();
    assert(link.startsWith(pubUrl + '/#t='), 'Cloud: il pannello Telefono mostra il link personale da aprire su altri dispositivi');
    await other.goto(link);
    await other.waitForSelector('#view-app:not(.hide)', { timeout: 15000 });
    assert(true, 'Cloud: con il link personale anche un secondo dispositivo entra');
    await ctx2.close(); await ctx3.close();
    console.log('\nE2E OK');
  } catch (e) {
    await page.screenshot({ path: path.join(shots, 'ERRORE.png'), fullPage: true }).catch(() => {});
    console.error('\nE2E FALLITO:', e.message, '\n--- log webapp ---\n' + app.out());
    process.exitCode = 1;
  } finally {
    await browser.close();
    app.p.kill(); fake2.p.kill(); fkag.p.kill(); fgh.p.kill(); if (pub) pub.p.kill();
    try { fs.readdirSync(proj).filter(f => /^e2e_gal_/.test(f)).forEach(f => fs.unlinkSync(path.join(proj, f))); } catch (e) {}
  }
})();
