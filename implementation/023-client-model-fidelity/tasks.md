# Tarefas — 023

- [x] T-001 — Copiar os Words anotados para pasta isolada e conferir o SHA-256
  (Draft `3afd6eb8…`, MSC `837c43da…`); Python sempre com `-I`.
- [x] T-002 — Oráculo do Draft Survey por script versionado
  (`scripts/build_draft_survey_model_text.py` → `templates/draft_survey.model-text.json`).
- [x] T-003 — Teste de fidelidade do Draft Survey (`draftSurveyFidelity.test.ts`) com
  extrator comum (`modelTextFidelity.ts`).
- [x] T-004 — Oráculo do MSC (`scripts/build_msc_model_text.py` →
  `templates/msc.model-text.json`) e extensão de `mscTemplateFidelity.test.ts` para o
  mesmo critério (texto inteiro, em ordem, com seções opcionais ligadas e desligadas).
- [x] T-005 — Fase Final do Draft Survey com as frases curtas do cliente; sumário e
  apóstrofo como no modelo. Extração sem mudança.
- [x] T-006 — Prova por mutação local revertida.
- [x] T-007 — Draft Survey real gerado e PDF conferido contra o Word do cliente.
- [x] T-008 — lint, typecheck, test, test:golden e check:specs.
- [ ] T-009 — Confirmar com o cliente os desvios registrados no oráculo (ver spec) e a
  posição do relatório fotográfico; publicar e homologar.
- [x] T-010 — Revisão dos dados: campos que o modelo do cliente imprime viram erro
  (`client-model-fields.ts`, em `validate()` e no avanço das fotos).
- [x] T-011 — Trava do Word montado antes do editor (`clientModelGate.ts` no job
  `build_working_docx` e na atualização de fotos do MSC); oráculos com `when`,
  `optional_slots`, `blank_unless`, `manual_regions` e `tolerated`; JSON no
  `Dockerfile.worker`; "Voltar à revisão dos dados" na falha da montagem.
- [x] T-012 — `clientModelGate.test.ts`: regras da trava e concordância campo a campo
  entre revisão e trava nas planilhas reais (Draft Survey e MSC).
- [ ] T-013 — Confirmar com o cliente as decisões da trava (ver spec, "Decisões
  tomadas sem o cliente").
- [x] T-014 — Build da imagem do web sem `tests/`: o `next build` usa
  `apps/web/tsconfig.build.json` (sem testes e fixtures) e o CI gera o web sem essa pasta.

## Validação local — 09/12/2026

- **Mutação** (cada uma revertida, com conferência de bytes ou `git status`):
  - template do Draft, "The vessel hydrometer was considered as official." sem "as":
    4 de 5 testes falham (`#276`);
  - código do Draft, "alongside vessel" → "alongside the vessel": 3 de 5 falham (`#147`);
  - template do MSC, "sounding table provided by" alterada: 2 de 3 falham;
  - código do MSC, "After calculations" → "After calculation": 1 de 3 falha (`#155`,
    só com a atualização de logbook/VRS ligada).
- **PDF real**: a planilha do PERSEUS I não está disponível. Usei a do HG ANTWERP
  (`Draft Survey.xlsx`, igual à fixture `draft_survey.real.v1.xlsx`, carga, três fases),
  com `buildReportDocx` em duas passagens e LibreOffice. As 185 frases fixas do oráculo
  aparecem no texto do PDF. A fase Final mostra "A water sample was collected in front
  of the mid draft, sea side." / "The vessel hydrometer was considered as official." /
  "The ballast quantity and fresh water was informed by Chief Officer.", como no Word
  do cliente. Controle: o PDF do próprio Word do cliente não traz 4 frases, todas
  correções registradas no oráculo ("Accordind", participantes anotados e
  referências de célula entre "MT" e "or"). Sem `pdftoppm` local, o ensaio saiu sem
  as imagens das abas, o que não afeta o texto.
- **Golden**: o snapshot do Draft muda só nos rótulos do sumário, no apóstrofo de
  "ship’s command" e nas frases da fase Final (carga e descarga).
- `pnpm lint`, `pnpm typecheck`, `pnpm test:golden` e `pnpm check:specs` passam.
  `pnpm test`: core, db e web passam. No worker, 10 testes de arquivos pesados
  (`buildDocxMsc`, `mscTemplateFidelity`, `generatePdf`, `bqsV2Runtime`) estouraram
  5 s sob carga. Os quatro arquivos passam isolados (109 testes), e a suíte do worker
  passa inteira com `--testTimeout=60000`.

## Validação da trava — 09/12/2026

- **Planilhas reais**: o HG ANTWERP como veio para na revisão (`client`, `operator`)
  e na trava ("Client: —", "Messrs. —"); preenchido, passa em carga, descarga, sem
  intermediária e com fim depois da meia-noite. O MSC como veio para em
  `surveyed_by` ("The soundings were performed by — ."); preenchido, passa completo,
  só ROB, com registros atualizados e com "Last attendances". A planilha do IOLCOS
  VISION (sem "Vessel’s figures" da Final) é recusada.
- **Campo a campo**: removendo cada campo da planilha real, a revisão bloqueia
  exatamente quando a trava recusaria o Word (Draft Survey; MSC completo e só ROB).
- **Mutação** (revertida, SHA-256 conferido): "jointly with the ship’s command" no
  Draft e "After calculation" no MSC fazem a trava recusar o Word real, citando
  `#145/#187/#237` e `#155`.
- `pnpm lint`, `pnpm typecheck`, `pnpm test` (core 313, db 38, web 275, worker 367),
  `pnpm test:golden` e `pnpm check:specs` passam. A tela de falha do editor ("Voltar
  à revisão dos dados") não foi conferida no navegador.

## Deploy do web — 10/12/2026

- Desde o T-010 o deploy do web falhava no Dokploy com o CI verde: o `.dockerignore`
  deixa `tests/` fora da imagem e `lib/__fixtures__/client-model.ts` (não é arquivo de
  teste, então o Next checa os tipos dele) importa `tests/fixtures/specs/*.json`.
  Reproduzido localmente movendo `tests/`: "Cannot find module
  '../../../../tests/fixtures/specs/draft_survey.v1.json'".
- Com o web parado na versão anterior e o worker atualizado, a revisão não cobrava os
  campos novos e a trava recusava o Word no editor (MSC GSL NINGBO: «Quantity
  disposed…: — m3 of Sludge»).
- Correção: `typescript.tsconfigPath: 'tsconfig.build.json'` no `next.config.ts`;
  `Toolbar.tsx` (TipTap, sem uso desde o Collabora) passa a importar os tipos das
  extensões que usa, antes vindos só de um teste. `lib/build-config.test.ts` falha se o
  build voltar a checar testes ou importar de `tests/`, e o CI gera o web sem a pasta.
- Build do web sem `tests/`, lint, typecheck e testes do web (278) passam.
