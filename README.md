<div align="center">

# Talking Avatar 3D optimizat prin LLM

**Animație facială procedurală în timp real, ghidată de un model lingvistic rulat local**

Proiect · Grafică pe Calculator · 2026

`Three.js r186` · `WebGL` · `Python 3.10+` · `FastAPI` · `Ollama` · `Piper TTS` · `glTF 2.0` · `ARKit blendshapes`

![Aplicația în funcțiune](docs/captura-aplicatie.png)

</div>

---

## Cuprins

1. [Pe scurt](#1-pe-scurt)
2. [Conformitatea cu cerințele](#2-conformitatea-cu-cerințele)
3. [Instalare și pornire](#3-instalare-și-pornire)
4. [Arhitectura sistemului](#4-arhitectura-sistemului)
5. [Pipeline-ul tehnic](#5-pipeline-ul-tehnic)
6. [Modelul 3D](#6-modelul-3d)
7. [Fluidizarea mișcării (lerp)](#7-fluidizarea-mișcării-lerp)
8. [Sincronizarea vocii cu animația](#8-sincronizarea-vocii-cu-animația)
9. [Performanță și optimizări](#9-performanță-și-optimizări)
10. [Interfața](#10-interfața)
11. [API](#11-api)
12. [Testare](#12-testare)
13. [Configurare](#13-configurare)
14. [Structura proiectului](#14-structura-proiectului)
15. [Limitări cunoscute](#15-limitări-cunoscute)

---

## 1. Pe scurt

Un avatar 3D care rostește, cu mișcări realiste ale buzelor, textul generat **token cu token** de un LLM rulat local prin **Ollama**, în **română** sau **engleză**.

Textul este descompus în **foneme**. Fonemele sunt grupate în **viseme** (formele vizibile ale gurii), iar fiecare visemă activează câteva **blendshape-uri Apple ARKit** pe un model 3D. Trecerea între stări este netezită prin **interpolare liniară** la fiecare cadru.

| | |
|---|---|
| **Varianta aleasă** | Web-Based: randare Three.js (WebGL), backend Python / FastAPI |
| **Rulează local** | LLM, conversie fonetică, voce și grafică funcționează fără internet |
| **Fără Ollama** | aplicația pornește în *mod demo*, cu streaming simulat |
| **Avatarul** | Andreea, farmacistă: corp întreg generat din cod, cu schelet, gesturi și mers |
| **Scena** | o farmacie construită procedural: rafturi cu medicamente, tejghea, firmă luminoasă |

---

## 2. Conformitatea cu cerințele

| Cerință | Implementare | Fișier |
|---|---|---|
| Trei module care comunică asincron (LLM → TTS + foneme → motor grafic) | pipeline producător–consumator cu `asyncio`, flux NDJSON spre browser | `backend/app/main.py` |
| Răspunsul Ollama procesat la nivel de token | `POST /api/chat` cu `"stream": true`, citit linie cu linie | `backend/app/llm.py` |
| Pre-procesarea animației în paralel cu generarea | fiecare propoziție completă pornește imediat o sarcină separată | `backend/app/main.py`, `segmenter.py` |
| Text → foneme → viseme | timeline cu durate și amplitudini per fonem | `backend/app/visemes.py` |
| Engleză: Rhubarb Lip Sync sau g2p | `g2p_en` (dicționarul CMU); Rhubarb opțional, din audio | `backend/app/phonemes/en.py`, `tts.py` |
| Română: reguli RegEx simplificate pe silabe | despărțire în silabe + reguli RegEx ordonate per silabă | `backend/app/phonemes/ro.py` |
| Model .GLTF/.GLB cu ARKit blendshapes / morph targets | `andreea.glb` (glTF 2.0) + încărcarea oricărui model propriu | `frontend/models/`, `js/scene.js` |
| Matricea de mapare a visemelor de bază | exact cele 6 grupe din cerințe (+ extensia `SH`) | `backend/app/visemes.py` |
| Lerp pe greutățile morph target-urilor | `w ← lerp(w, țintă, α)` la fiecare cadru, dependent de Δt | `frontend/js/avatar/blendshapeController.js` |

---

## 3. Instalare și pornire

### Cerințe de sistem

| Componentă | Versiune | Obligatoriu |
|---|---|---|
| Python | 3.10 sau mai nou | da |
| Browser | Chrome sau Edge (WebGL 2) | da |
| [Ollama](https://ollama.com) | orice versiune recentă | nu (există mod demo) |
| [Piper TTS](#piper-tts) | 2023.11.14-2 | nu (se folosește vocea din browser) |

### Pornire rapidă

```bash
# 1. (opțional) un model pentru Ollama
ollama pull llama3.2        # gemma3 sau qwen2.5 se descurcă mai bine în română

# 2. aplicația
run.bat                     # Windows (dublu-click)
./run.sh                    # Linux / macOS
```

Scriptul creează mediul virtual, instalează dependențele, pornește serverul și deschide **http://localhost:8000**.

### Pornire manuală

```bash
pip install -r requirements.txt
cd backend
uvicorn app.main:app --port 8000
```

> [!NOTE]
> La prima pornire, `g2p_en` descarcă o singură dată datele NLTK (`cmudict`, tagger). E nevoie de internet doar atunci.

---

## 4. Arhitectura sistemului

```
┌────────────────┐   tokeni    ┌──────────────────────┐  audio + viseme  ┌──────────────────────┐
│  Ollama (LLM)  │ ──────────▶ │  Modul TTS + foneme  │ ───────────────▶ │  Motor grafic 3D     │
│  stream NDJSON │             │  backend/app/        │     NDJSON       │  Three.js · WebGL    │
└────────────────┘             └──────────────────────┘                  └──────────────────────┘
```

Backend-ul trimite spre browser un flux **NDJSON**, adică o linie JSON pentru fiecare eveniment:

| Eveniment | Conținut | Folosit pentru |
|---|---|---|
| `start` | modelul folosit | afișare |
| `token` | fragmentul de text tocmai generat | chat-ul se completează live |
| `utterance` | o propoziție: text normalizat, viseme, cuvinte, foneme, audio opțional | voce + animație |
| `llm_done` | textul complet | istoricul conversației |
| `done` | timpul până la primul token, până la prima propoziție și total | panoul de metrici |

---

## 5. Pipeline-ul tehnic

### 5.1 Generarea textului în mod streaming

`llm.py` citește răspunsul Ollama token cu token, iar `main.py` îl procesează ca pe un pipeline producător–consumator:

1. **Producătorul** primește tokenii, îi trimite imediat în browser și îi dă segmentatorului.
2. Când o **propoziție** este completă, pornește o sarcină `asyncio` care o transformă în viseme și audio, **în paralel** cu generarea în continuare a textului.
3. **Consumatorul** trimite propozițiile procesate **în ordinea corectă**.

Avatarul începe să vorbească după prima bucată de text, nu după tot răspunsul. Prima bucată se oprește deja la prima virgulă, ca așteptarea inițială să fie cât mai scurtă.

### 5.2 Normalizarea textului

`textnorm.py` elimină markdown-ul, emoji-urile și link-urile și scrie numerele în litere:

```
„Am 21 de ani și 21 000 de lei.”  →  „Am douăzeci și unu de ani și douăzeci și una de mii de lei.”
```

Același text normalizat merge la voce și la viseme, deci cifrele nu pot desincroniza buzele.

### 5.3 Română: reguli RegEx pe silabe

Româna are o ortografie aproape fonetică. Excepțiile (ce/ci, che/chi, ge/gi, diftongii, „i” final asilabic) depind doar de contextul imediat, așa că nu e nevoie de un dicționar de pronunție.

**Pasul 1: despărțirea în silabe** (`phonemes/ro.py`), după regulile simplificate din gramatică:

| Regulă | Exemplu |
|---|---|
| V-CV: o consoană între vocale trece la silaba următoare | *bu-nă* |
| VC-CV: două consoane se despart | *as-cul-ta* |
| consoană + l/r rămân împreună | *gra-fi-că*, *a-cru* |
| VC-CCV pentru trei consoane, cu excepțiile VCC-CV | *punc-te*, *sculp-tor* |
| diftongi și triftongi recunoscuți prin RegEx | *floa-re*, *sea-ră* |
| hiat la final de cuvânt | *fa-mi-li-e* |
| „i” final asilabic lipit de silaba anterioară | *lupi*, *ochi* |

**Pasul 2: reguli RegEx ordonate**, aplicate pe fiecare silabă. Lookahead și lookbehind dau contextul, iar prima regulă care se potrivește câștigă:

| Regulă | Exemplu | Foneme |
|---|---|---|
| `chi(?=vocală)` | chiar | `k j a r` |
| `ch(?=[ei])` | chema | `k e m a` |
| `ci(?=[aouăâî])` | ciorbă | `tS o r b @` |
| `c(?=[ei])` | cer | `tS e r` |
| `ge(?=a)` | geam | `dZ a m` |
| `e(?=a)`, `o(?=a)` | seară | `s e_ a r @` |
| `ș`, `ț`, `j`, `x` | țară | `ts a r @` |

Pentru că regulile lucrează pe silabă, distincția vocală / semivocală rezultă automat: în *iar-nă* „i” devine semivocala `j`, iar în *fa-mi-li-e* rămâne vocală.

<details>
<summary>Notația fonemelor</summary>

| Simbol | Sunet | Simbol | Sunet |
|---|---|---|---|
| `@` | ă | `tS` | ce / ci |
| `1` | â / î | `dZ` | ge / gi |
| `j`, `w` | semivocale | `S` | ș |
| `e_`, `o_` | e / o din „ea” / „oa” | `ts` | ț |
| | | `Z` | j |

</details>

### 5.4 Engleză: g2p și Rhubarb

Ortografia engleză nu este fonetică (*though* `DH OW1`, *through* `TH R UW1`, *tough* `T AH1 F`). Ordinea de preferință:

1. **Rhubarb Lip Sync** (dacă e în `PATH` și se folosește Piper): visemele sunt extrase direct din semnalul audio. Formele Preston Blair A–H sunt convertite în visemele proiectului.
2. **`g2p_en`**: dicționarul CMU plus o rețea neuronală pentru cuvintele necunoscute, cu foneme ARPAbet și accent.
3. **Reguli RegEx de rezervă**, dacă `g2p_en` lipsește. `GET /api/config` arată varianta activă.

### 5.5 Durate și amplitudini

Fiecare fonem are o durată medie (vocalele ~100 ms, consoanele 50–90 ms), ajustată de viteza vorbirii. Vocalele reduse (ă, î, semivocalele, vocalele neaccentuate din engleză) primesc o **amplitudine** mai mică, deci gura se deschide mai puțin. Visemele consecutive identice sunt unite, ca gura să nu „tremure”.

### 5.6 Matricea de mapare a visemelor

Definită în `visemes.py` și trimisă browserului prin `/api/config`:

| Foneme | Visemă | Mișcare facială | Blendshape-uri ARKit (greutate) |
|---|---|---|---|
| A, AH, O, UH | `AA` | deschidere mare, rotundă | `jawOpen` 0.55 · `mouthFunnel` 0.35 |
| E, EH, AE, I | `EE` | deschidere medie, întinsă lateral | `mouthSmileLeft/Right` 0.45 · `jawOpen` 0.20 |
| B, M, P | `MBP` | buze complet închise | `mouthClose` 0.90 |
| F, V | `FV` | dinții superiori ating buza inferioară | `mouthShrugLower` 0.80 · `mouthUpperUp` 0.25 · `jawOpen` 0.06 |
| W, OO | `WOO` | buze strânse, aduse în față | `mouthPucker` 0.90 · `jawOpen` 0.08 |
| L, D, T, N, S | `LDT` | gura ușor întredeschisă | `jawOpen` 0.12 · `mouthStretchLeft/Right` 0.35 |
| ș, j, ce/ci, ge/gi | `SH` | *extensie:* buze ușor rotunjite | `mouthFunnel` 0.55 · `mouthPucker` 0.20 · `jawOpen` 0.10 |
| pauză | `SIL` | repaus | — |

Celelalte consoane (r, k, g, h, ț) intră în grupa `LDT`. Extensia `SH` se dezactivează cu `USE_SH_VISEME = False`; atunci ș, j, ci și gi revin în `LDT`, exact ca în matricea de bază.

![Visemele pe avatar](docs/viseme.png)

---

## 6. Modelul 3D

### Avatarul procedural

`proceduralAvatar.js` generează avatarul integral din cod, fără fișiere externe, cu morph targets cu nume standard ARKit:

- **Capul**: sferă deformată analitic (oval, maxilar, bărbie, orbite, pomeți), cu morph target `jawOpen` pe zona maxilarului.
- **Buzele**: suprafață parametrizată (θ, s) în jurul gurii. Fiecare blendshape este o funcție de deplasare calculată analitic, iar normalele morph sunt recalculate, deci iluminarea urmează deformarea.
- **Interiorul gurii prin stencil buffer**: deschiderea dintre buze este un poligon „portal” care scrie 1 în stencil. Pielea se desenează doar unde stencil ≠ 1, iar dinții, limba și cavitatea doar unde stencil = 1. Gura se deschide fără o gaură reală în mesh.
- **Ochii**: clipitul este morph target ARKit (`eyeBlinkLeft/Right`). Raza pleoapei e aleasă astfel încât interpolarea liniară, care urmează coarda arcului, să nu intre în globul ocular. Clipitul e aleator, cu mișcări sacadate ale privirii.
- **Părul**: mii de fire generate ca panglici subțiri (`StrandBuilder`), cu material fizic **anizotrop** (luciul se întinde de-a lungul firului, ca la părul real), peste o calotă mai închisă care dă volum. Sprâncenele și genele sunt tot din fire.
- **Ochii**: irisul are o textură desenată pe canvas în coordonate polare (fibre radiale căprui), plus o cornee transparentă cu reflexie.
- **Aspectul**: după portretul `Andreea-aprobs.png` (paleta e în constanta `LOOK`): păr blond tapat, ochelari dreptunghiulari din acetat mov.
- **Privirea**: capul și ochii urmăresc cursorul mouse-ului când acesta trece peste scenă.

### Corpul și scheletul

`avatar/body.js` construiește corpul întreg, tot din cod:

- **Suprafețe prin loft**: trunchiul, halatul și membrele sunt generate din secțiuni transversale (super-elipse) interpolate Catmull-Rom de-a lungul unei axe.
- **Schelet ierarhic** (cinematică directă): 15 articulații, `Hips → Spine → Neck → cap`, plus umăr / cot / încheietură și șold / genunchi / gleznă pe fiecare parte. Rotația unui părinte mișcă tot lanțul de sub el.
- **Ținuta**: halat alb de farmacist cu garnituri verzi, rever, buzunare, pix și ecuson cu text desenat pe canvas; pantaloni bleumarin; saboți albi cu platformă și talpă mov, cu inscripția „PHARMACIST”.

### Gesturile

`avatar/gestures.js` (clasa `BodyAnimator`) combină o **poză de repaus** cu **gesturi** declanșate:

- **Repaus**: respirație, mutarea greutății de pe un picior pe altul; în timp ce vorbește, mâinile gesticulează în ritmul vocii (amplitudinea audio).
- **8 gesturi**: Wave, Cheer, Think, Shrug, Bow, Dance, Spin, Nod (butoane sau tastele **1–8**).
- **Declanșate de cuvinte**: anumite cuvinte din mesaj pornesc gestul potrivit, de ex. *salut / hello* → Wave, *bravo / super* → Cheer, *mulțumesc / thank* → Bow, *nu știu* → Shrug, *dansează* → Dance.
- **Think** este pus automat cât timp LLM-ul își pregătește răspunsul.

### Scena: farmacia

`pharmacy.js` construiește decorul procedural, fără modele descărcate: podea cu gresie (textură pe canvas) care primește umbre, rafturi cu sute de cutii și flacoane (`InstancedMesh`, un singur apel de desenare), firma „PHARMACY” cu cruce verde care pulsează când vorbește Andreea, tejgheaua cu monitor SIUI, tastatură și terminal de card, și o plantă. Umbrele sunt moi (`PCFShadowMap`).

Butonul **Behind counter** (tasta **B**) o trimite pe Andreea în spatele tejghelei: `avatar/walker.js` o mută pe un traseu, o întoarce în direcția de mers, animă pașii, iar camera o urmărește. La a doua apăsare se întoarce.

### Efectul „Blow my mind”

Butonul 🤯 (tasta **9**), pentru pacienții grăbiți sau zilele în care SIUI nu merge (`effects/nuke.js`):

1. **Rage**: Andreea se înroșește, capul se umflă și tremură, iese abur pe urechi, se aude un fluierat ca de ceainic.
2. **Boom**: flash alb, cutremurul camerei, sferă de șoc, inel pe podea, minge de foc și o ciupercă de fum care se rostogolește. Ochelarii zboară și aterizează pe podea.
3. **După**: Andreea reapare acoperită de funingine, tușește și spune că s-a calmat; funinginea dispare treptat.

Particulele sunt `THREE.Points` cu `ShaderMaterial` propriu (mărime, culoare RGBA și rotație per particulă); focul folosește amestec aditiv, fumul amestec normal. Sunetele sunt sintetizate cu Web Audio.

### Exportul .GLB

`frontend/models/andreea.glb` (glTF 2.0 binar, ~38 MB) este exportat cu `GLTFExporter` (`avatar/exportGLB.js`). Conține avatarul complet (cap, păr, corp, ținută) și:

| Mesh | Morph targets |
|---|---|
| buze | 11: `jawOpen`, `mouthFunnel`, `mouthPucker`, `mouthClose`, `mouthShrugLower`, `mouthSmileLeft/Right`, `mouthStretchLeft/Right`, `mouthUpperUpLeft/Right` |
| cap | `jawOpen`, `mouthSmileLeft/Right` |
| maxilar, limbă | `jawOpen` |
| pleoape, gene | `eyeBlinkLeft`, `eyeBlinkRight` |

Articulațiile corpului sunt păstrate ca noduri cu nume (`Hips`, `Spine`, `ShoulderL`…). La încărcare, aplicația le regăsește și le leagă din nou de `BodyAnimator`, deci modelul exportat face aceleași gesturi ca avatarul procedural.

glTF nu are stencil buffer, așa că la export portalul gurii devine o gaură reală, decupată în interiorul conturului buzelor și acoperită de ele când gura e închisă. Modelul exportat trece prin același pipeline ca orice model extern: `GLTFLoader` → controlerul de blendshape-uri → lerp.

### Modele proprii

Butonul **Load .glb model** încarcă orice personaj exportat cu blendshape-uri ARKit, de exemplu din Character Creator, Avaturn sau Blender (cu add-on-uri de tip Faceit). Controlerul acceptă convenții diferite de nume (`jawOpen`, `Jaw_Open`, `JawOpen`, `mouthSmile_L`). Dacă modelul are doar visemele Oculus (`viseme_aa`, `viseme_PP`…), le folosește pe acelea.

---

## 7. Fluidizarea mișcării (lerp)

`blendshapeController.js` aduce la fiecare cadru greutățile curente spre cele țintă:

```
w ← lerp(w, țintă, α),    α = 1 − e^(−k·Δt)
```

| Proprietate | Detaliu |
|---|---|
| Independent de FPS | α depinde de Δt, deci animația arată la fel la 30, 60 sau 144 FPS |
| Viteze separate | gura k = 18 · maxilarul 16 · pleoapele 45 · sprâncenele 7 |
| Co-articulare | în ultimele 45 ms ale unei viseme, gura ia deja forma următoarei (`timeline.js`) |

**Comparație live:** bifați **No interpolation** (α = 1: mișcare sacadată, „robotică”) sau modificați sliderul **Lerp smoothing (k)**.

---

## 8. Sincronizarea vocii cu animația

`speechPlayer.js` redă propozițiile în ordine și oferă un **ceas comun** pentru voce și buze:

| Motor de voce | Ceasul animației |
|---|---|
| **Piper** (server) | `AudioContext.currentTime`; timeline-ul e rescalat pe server la durata exactă a fișierului WAV |
| **Web Speech** (browser) | resincronizare la începutul fiecărui cuvânt (`onboundary`); fără aceste evenimente, viteza reală a vocii e învățată după fiecare propoziție (medie exponențială) |
| **No sound** | ceasul sistemului |

Cu Piper, amplitudinea semnalului audio (`AnalyserNode`) modulează suplimentar deschiderea maxilarului.

### Piper TTS

Interfața selectează automat Piper când serverul are o voce pentru limba aleasă, deci vocea românească funcționează în orice browser, fără voci instalate în sistem.

Piper și vocile **nu sunt incluse în repository** (fișiere mari, de ~160 MB în total, cu licențele lor). Fără ele aplicația funcționează normal, cu vocea din browser. Instalare:

1. Programul: din [Piper releases](https://github.com/rhasspy/piper/releases/tag/2023.11.14-2) se descarcă `piper_windows_amd64.zip` (sau varianta pentru Linux / macOS) și se dezarhivează în `tools/piper/`.
2. Vocile: din [piper-voices](https://huggingface.co/rhasspy/piper-voices) se descarcă, pentru fiecare voce, fișierul `.onnx` **și** `.onnx.json`, în `tools/piper-voices/`:

| Limbă | Voce | Fișier | Pe Hugging Face |
|---|---|---|---|
| Română | Mihai | `tools/piper-voices/ro_RO-mihai-medium.onnx` | `ro/ro_RO/mihai/medium/` |
| Engleză | Lessac | `tools/piper-voices/en_US-lessac-medium.onnx` | `en/en_US/lessac/medium/` |

3. Se copiază `.env.example` ca `.env`. Căile de mai sus sunt deja completate acolo; pe Linux / macOS, `PIPER_BIN` devine `tools/piper/piper`.

---

## 9. Performanță și optimizări

### Latență măsurată

`llama3.2:3b` pe CPU, trei întrebări în română de câte 70–90 de tokeni (valori din evenimentul `done`):

| Metrică | Valoare |
|---|---|
| Timp până la primul token | ≈ 0,8 s |
| Timp până la prima bucată gata de animat | 1,8–4,9 s |
| Răspuns complet | 7–9 s |
| Conversia text → viseme | < 1 ms / propoziție |

Prima bucată se oprește deja la prima virgulă (`segmenter.py`). Înainte de această optimizare, avatarul aștepta toată prima propoziție, aproximativ 10 s. După prima bucată nu apar pauze, pentru că modelul generează text mai repede decât este rostit.

### Optimizări

| Optimizare | Efect |
|---|---|
| **Streaming end-to-end** | vorbirea pornește după prima bucată de text, nu după tot răspunsul |
| **Prima bucată scurtă** | prima bucată se taie la prima virgulă: latența scade de la ~10 s la 2–5 s |
| **Pipeline paralel** | fonetica și sinteza vocii pentru propoziția *n+1* rulează cât avatarul o rostește pe *n* |
| **Audio decodat dinainte** | următorul fișier WAV este gata înainte să fie nevoie de el |
| **Model menținut în memorie** | `keep_alive` și un apel de *warm-up* la selectarea modelului |
| **Cost mic pe cadru** | căutare incrementală în timeline (cursor); un singur controler pentru toate mesh-urile; morph targets relative |
| **Totul local** | Three.js inclus în `frontend/vendor/`, fără CDN |

---

## 10. Interfața

| Element | Funcție |
|---|---|
| **LLM / Direct** | conversație cu modelul, sau rostirea exactă a textului introdus (util pentru cuvinte dificile) |
| **Panoul de metrici** | first token · first sentence · lips start |
| **Debug panel** | greutățile ARKit în timp real, linia temporală colorată a visemelor și fonemele fiecărui cuvânt, despărțite în silabe |
| **Wireframe** | rețeaua de poligoane a avatarului |
| **Articulation intensity** | scalează toate greutățile visemelor |
| **Idle motion** | mișcările de repaus (respirație, clipit, privire) |
| **Procedural avatar / Andreea (.glb) / Export .glb** | comutarea între avatarul generat din cod și cel exportat, plus regenerarea fișierului |
| **Load .glb model** | încărcarea unui personaj propriu (vezi [Modele proprii](#modele-proprii)) |
| **Full body / Half / Face** | încadrarea camerei: corp întreg, de la talie în sus, prim-plan |
| **Behind counter** | Andreea merge în spatele tejghelei și înapoi |
| **Bara de gesturi** | cele 8 gesturi și „Blow my mind” |
| **Subtitrarea** | propoziția rostită, afișată peste scenă |

**Taste rapide** (când cursorul nu e în caseta de text):

| Tastă | Acțiune |
|---|---|
| `1`–`8` | Wave, Cheer, Think, Shrug, Bow, Dance, Spin, Nod |
| `9` | Blow my mind |
| `F` / `H` / `C` | Full body / Half / Face |
| `B` | Behind counter |
| `Enter` / `Shift+Enter` | trimite mesajul / rând nou |

**Introducerea**: la pornire, Andreea se prezintă cu voce și face un tur al interfeței: fiecare buton de gest este evidențiat pe rând, ea spune la ce folosește și execută gestul, inclusiv „Blow my mind”. Dacă browserul blochează sunetul până la prima interacțiune, apare butonul **Say hello to Andreea**, iar primul click sau prima tastă pornește introducerea. Trimiterea unui mesaj sau **Stop** o întrerup.

Camera se rotește cu mouse-ul în limite fixe (aproximativ ±50° lateral, ca avatarul să fie văzut mereu din față, iar portalul gurii să rămână corect), iar capul și ochii Andreei urmăresc cursorul.

---

## 11. API

| Metodă | Rută | Descriere |
|---|---|---|
| `POST` | `/api/chat` | conversație cu LLM; răspuns NDJSON în streaming |
| `POST` | `/api/speak` | text direct → o propoziție cu viseme (și audio) |
| `GET` | `/api/config` | matricea viseme → blendshape-uri, capabilitățile TTS și g2p |
| `GET` | `/api/models` | modelele Ollama instalate |
| `POST` | `/api/warmup` | încarcă modelul în memorie |
| `GET` | `/api/health` | verificare de stare |

<details>
<summary>Exemplu: <code>POST /api/speak</code></summary>

```json
// cerere
{ "text": "Bună ziua!", "lang": "ro", "tts": "none" }

// răspuns (prescurtat)
{
  "type": "utterance",
  "text": "Bună ziua!",
  "visemes": [
    { "v": "MBP", "t": 0.000, "d": 0.065, "a": 1.0 },
    { "v": "WOO", "t": 0.065, "d": 0.100, "a": 1.0 },
    { "v": "LDT", "t": 0.165, "d": 0.060, "a": 1.0 },
    { "v": "AA",  "t": 0.225, "d": 0.075, "a": 0.6 }
  ],
  "duration": 1.075
}
```

`v` = visema, `t` = momentul de start (s), `d` = durata (s), `a` = amplitudinea.

</details>

---

## 12. Testare

```bash
cd backend
pytest -q
```

**27 de teste automate**, toate trec. Acoperă despărțirea în silabe, regulile fonetice, scrierea numerelor în litere, construirea timeline-ului, segmentarea fluxului de tokeni și rutele API.

---

## 13. Configurare

Setările se citesc din `.env` (model: `.env.example`). Căile relative sunt rezolvate față de folderul proiectului.

| Variabilă | Implicit | Descriere |
|---|---|---|
| `OLLAMA_URL` | `http://localhost:11434` | adresa Ollama |
| `OLLAMA_MODEL` | *(primul instalat)* | modelul folosit, de ex. `llama3.2:3b` |
| `OLLAMA_KEEP_ALIVE` | `15m` | cât timp rămâne modelul în memorie |
| `MAX_TOKENS` | `350` | lungimea maximă a răspunsului |
| `TEMPERATURE` | `0.7` | creativitatea modelului |
| `PIPER_BIN` | `piper` | executabilul Piper |
| `PIPER_MODEL_RO` / `PIPER_MODEL_EN` | — | vocile Piper (`.onnx`) |
| `RHUBARB_BIN` | `rhubarb` | executabilul Rhubarb Lip Sync |

---

## 14. Structura proiectului

```
talking-avatar/
├── backend/
│   ├── app/
│   │   ├── main.py              # FastAPI: pipeline asincron producător/consumator
│   │   ├── llm.py               # client Ollama în streaming + mod demo
│   │   ├── segmenter.py         # flux de tokeni → propoziții
│   │   ├── textnorm.py          # curățare markdown/emoji, numere → cuvinte (RO/EN)
│   │   ├── visemes.py           # foneme → viseme → blendshape-uri + timeline
│   │   ├── tts.py               # Piper TTS și Rhubarb Lip Sync
│   │   ├── config.py            # setări (.env)
│   │   └── phonemes/
│   │       ├── ro.py            # română: silabe + reguli RegEx
│   │       └── en.py            # engleză: g2p_en (CMUdict) sau RegEx
│   └── tests/test_pipeline.py
├── frontend/
│   ├── index.html
│   ├── css/style.css
│   ├── js/
│   │   ├── main.js                        # bucla de animare și interfața
│   │   ├── scene.js                       # renderer, lumini, cameră, încărcare GLB
│   │   ├── api.js                         # citirea fluxului NDJSON
│   │   ├── pharmacy.js                    # decorul: farmacia procedurală
│   │   ├── avatar/proceduralAvatar.js     # capul, părul, ochii + morph targets
│   │   ├── avatar/body.js                 # corpul, ținuta, saboții, scheletul
│   │   ├── avatar/gestures.js             # repaus + gesturi (BodyAnimator)
│   │   ├── avatar/walker.js               # mersul în spatele tejghelei
│   │   ├── avatar/blendshapeController.js # aplicarea greutăților cu lerp
│   │   ├── avatar/exportGLB.js            # export glTF binar cu morph targets
│   │   ├── effects/nuke.js                # efectul „Blow my mind”
│   │   ├── lipsync/timeline.js            # eșantionarea visemelor + co-articulare
│   │   └── lipsync/speechPlayer.js        # voce + ceas comun
│   ├── img/andreea.png                    # mini-portretul din chat
│   ├── models/andreea.glb                 # avatarul exportat (glTF 2.0)
│   └── vendor/three/                      # Three.js r186 (offline)
├── tools/                                 # Piper + vocile RO/EN (nu sunt în repository, vezi Piper TTS)
├── docs/                                  # capturi de ecran
├── requirements.txt · .env.example · run.bat · run.sh
```

---

## 15. Limitări cunoscute

- **Despărțirea în silabe este simplificată.** Unele hiaturi și diftongi (*zi-ua*, *a-ici*) pot fi împărțite diferit față de normă; visemele rezultate sunt însă aceleași.
- **Duratele fonemelor sunt medii estimate.** Cu vocea din browser, precizia depinde de evenimentele de cuvânt oferite de vocea aleasă. Piper oferă sincronizarea cea mai exactă.
- **Latența depinde de hardware.** Pe CPU, timpul până la prima bucată de text este dominat de viteza de generare a modelului. Dacă prima propoziție nu are nicio virgulă, se așteaptă propoziția întreagă.
- **Prima pornire a serverului e mai lentă.** Dicționarul englez (`g2p_en`) se încarcă la prima cerere, în ~8 s; pagina așteaptă să afle vocile disponibile înainte de primul mesaj.
- **`andreea.glb` are ~38 MB**, din cauza miilor de fire de păr. Avatarul procedural se generează în browser în câteva secunde și nu are nevoie de fișier.
- **Avatarul procedural este stilizat.** Pentru un aspect fotorealist se poate încărca orice model .GLB cu blendshape-uri ARKit.
