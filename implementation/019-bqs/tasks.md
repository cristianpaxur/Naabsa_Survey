# Tarefas — 019 BQS

Estado em 28/12/2026. A v5 está ativa para novos BQS. As notas abaixo registram as etapas anteriores.

- [x] T-001 Inventariar XLSX/PDF, preservar originais e registrar hashes.
- [x] T-002 Mapear 95 campos, quatro tabelas, eventos, amostras e cinco slots.
- [x] T-003 Registrar confirmação de 19:10 e campos manuais posteriores.
- [x] T-004 Criar spec v1 e template Word reconstruído do PDF autorizado.
- [x] T-005 Implementar adapter, reconciliação de cálculos e preservação de zero.
- [x] T-006 Integrar BQS ao worker, atualização de fotos e conversão do snapshot.
- [x] T-007 Registrar migration sem ativação e testar idempotência local.
- [x] T-008 Gerar Word/PDF do caso fornecido, revisar sete páginas e emitir mapa de campos.
- [x] T-009 Executar testes, revisão independente e corrigir os achados.
- [x] T-010 Homologar upload → revisão → fotos → edição/salvamento/reabertura → PDF no Collabora/WOPI de destino.
- [x] T-011 Após aceite e autorização correspondente, publicar código e ativar o spec. Dados/fotos reais continuam obrigatórios antes de enviar um relatório ao cliente.

Atualização: o usuário autorizou homologação e ativação em 23/10/2026. Build
de produção aprovado; aplicação autenticada. Usuário autenticou o Dokploy; worker confirmado com autodeploy na branch de produção. Plano e estado em [deployment.md](deployment.md).

Não encerra toda a implementação 009 nem outros tipos de relatório.

Interrupção em 23/10/2026 às 15:34–15:38: painel e aplicação não respondem
por TCP desta máquina. Nenhum deploy/ativação realizado. T-010/T-011 pendentes
do restabelecimento do acesso; versão local revisada e testes aprovados.

Retomada posterior: Collabora recuperado, healthcheck corrigido e pré-conversão
BQS de 7 páginas aprovada nos campos essenciais. Código 914eccf publicado em
web/worker; tipo/spec cadastrados inativos e relatório QA criado. T-010 aguarda
permissão local da extensão Chrome para executar upload e fluxo real. T-011
continua pendente de homologação e ativação. Detalhes e IDs em deployment.md.

Revisão em 26/10/2026 com os originais Word/XLSX: T-001 a T-009 refeitos
para v2 (128 campos, quatro tabelas editáveis, cinco áreas de fotos). Spec1
preservada. 808 testes passaram, sete skips; lint, tipos, specs e build
aprovados. Prévia no Collabora de produção aprovada visualmente e com todas
as 21 entradas de sumário. Web/worker em 62e022e; spec2 cadastrada inativa e
QA separado criado. T-010 aguarda seleção manual de BQS_HOMOLOGACAO.xlsx
na tela aberta, pois a extensão recusa upload automatizado de arquivo local.
T-011: publicação do código concluída; ativação depende do ciclo real T-010.

Continuação por código/logs: upload e extração reais concluídos, três fotos de
teste enviadas, edição nativa salva por WOPI na revisão2 e reaberta. A troca de
fotos após essa gravação revelou perda dos SDTs no Collabora. Correção em
4205a34/a614dcc usa cinco ranges nativos e guardas de preservação; 24 testes
focados passaram e a revisão independente não deixou achados pendentes.
T-010 continua aberto até repetir a atualização de fotos no código publicado,
aprovar o snapshot e revisar todas as páginas do PDF final. BQS ainda inativo.

Encerramento em 26/10/2026: web/worker728f327, QA recuperado com preservação
integral do texto em r3, troca real de fotos publicada em r4, editor reaberto,
snapshot aprovado igual ao Word de trabalho r4, PDF7páginas com21 destinos do
sumário válidos e fotos corretas, todas as páginas inspecionadas. Aceites nativo
e visual registrados antes de ativar spec1540c475-26d2-490f-9fd4-36ecf47a60cc.
BQS selecionável em Novo relatório no Chrome do usuário; botão de continuidade
habilitado. Tipos legados e relatórios anteriores preservados. T-010/T-011
concluídos; artefatos de teste identificados em output/bqs-v2/LEIA-ME.md.

## Padronização visual solicitada em 16/11/2026

- [x] T-012 Comparar MSC/Draft/BQS, reutilizar componentes do MSC e incorporar
  as mesmas fontes no BQS, preservando dados e âncoras do editor.
- [x] T-013 Validar capa, tabelas, todas as páginas e ciclo nativo no Collabora.
- [x] T-014 Publicar o template validado para novas montagens BQS e conferir
  versão instalada. Documentos já salvos mantêm seu histórico.

Encerramento em 16/11/2026: web e worker publicados em 845f2df, template
instalado conferido por SHA256. Teste na rota WOPI real salvou e reabriu r2,
preservando conteúdo, fontes e revisão anterior; PDF final de seis páginas
validado. BQS habilitado e selecionado na tela Novo relatório, com continuidade
para a planilha disponível. Evidências em deployment.md e
output/bqs-layout-20261116/. T-012 a T-014 concluídos.

## Revisão de 01/12/2026

- [x] T-015 Conferir o XLSX e o Word revisados, mapear os campos e preparar uma
  cópia da planilha com os três totais corrigidos.
- [x] T-016 Integrar a spec e o template v3 ao worker, com registro aditivo.
- [x] T-017 Validar localmente dados, tabelas, fotos, Word, PDF e o ciclo de
  edição e reabertura no Collabora com um host WOPI de teste.
- [x] T-018 Homologar no ambiente de destino e publicar a v3 para novos relatórios.

A prévia passou pelo Collabora CODE 26.04.1.4 com 21 entradas do sumário
conferidas. Os ensaios locais cobriram uma edição pelo editor, PutFile, reabertura
e a edição no PDF, além de duas gravações nativas com troca de fotos. A migration
0032 registra a spec sem alterar o ponteiro ativo. Os originais e as evidências
da vistoria ficam no diretório privado do trabalho.

Web e worker publicados em `05512b0`. A migração `0032` cadastrou a v3, e o
teste sintético em produção confirmou a gravação e a reabertura via WOPI e o
PDF de cinco páginas. A v3 foi ativada após o teste e conferida no banco.
O [registro do deploy](deployment.md#publicação-do-bqs-v3-em-01122026) contém as evidências.

## Segunda revisão de 01/12/2026

- [x] T-019 Comparar os anexos, mapear a planilha ampliada e corrigir os três
  totais do navio em uma cópia.
- [x] T-020 Integrar a BQS v4 com dez tanques e os valores do inspetor por etapa.
- [x] T-021 Substituída pela T-025. A v4 estava ativa na verificação inicial do servidor em 28/12/2026.

## Revisão de dados BQS em 08/12/2026

- [x] T-022 Exibir a versão do mapeamento e os erros de leitura na revisão do
  BQS. Filtrar avisos indevidos de horários opcionais e do término já registrado.

Validação local com a planilha conferida da revisão de dezembro. A spec v4
extraiu 138 campos sem pendências. O término às 01:00 do dia seguinte apareceu
na revisão e nos dados do Time Log enviados ao Word. O ensaio simulou avisos de
IA e confirmou a mensagem de origem após provocar um rótulo incompatível e um
horário ilegível.

- [x] T-023 Blindar os avisos da revisão: a IA só faz afirmações que o código
  verifica, e datas, cronologia, IMO e ausências passam a ter regras
  determinísticas. Ler os rótulos do Time Log sem diferenciar maiúsculas de
  minúsculas nem espaços extras.

A revisão de 13/11/2026 mostrou avisos falsos nas células `F20` e `F27`, que
estavam vazias, e um aviso em `C15` dizendo que a data de 2026 estava "no
futuro", porque o modelo não sabia a data de hoje. O histórico mostra o mesmo
padrão em outras correções, cada uma remendando o prompt: tonelagem
"truncada" na convenção de milhares, precisão decimal, diferenças calculadas,
fluxômetro sem leitura, total do navio, início "ausente" e fase intermediária
inexistente. A correção muda o contrato em vez de acrescentar mais um remendo.

- **A IA não escreve avisos.** Ela só pode afirmar que um campo numérico
  informado está fora da faixa plausível `{field, min, max}`, com
  `0 < min < max`. O código confere com o valor real e só publica quando o
  valor está mais de 3× fora da faixa, o que indica vírgula deslocada, dígito a
  mais ou unidade trocada. A mensagem é escrita pelo código com os valores. A
  afirmação fica gravada em `Issue.claim` e é conferida de novo na tela.
- **Texto livre é descartado**, inclusive os avisos já gravados, que somem ao
  publicar. Ficam de fora da IA os campos vazios, `-`, `N/A` e `N/I`, os
  campos calculados, a tonelagem abaixo de 1000 (escala ambígua) e o
  fluxômetro sem leituras.
- **Novas regras determinísticas** (`deterministic-checks.ts`), todas de nível
  aviso:
  - Data de evento posterior a amanhã, com um dia de folga para o fuso. Datas
    de calibração ficam de fora.
  - Desembarque antes do embarque e término do abastecimento antes do início
    no BQS.
  - Vistoria final antes da inicial no Draft Survey.
  - Dígito verificador do IMO.
  - A cronologia compara data e hora, então operações que cruzam a meia-noite
    não geram aviso.
- `normalizeRowLabel` iguala maiúsculas, minúsculas e espaços, inclusive NBSP,
  tanto no extrator quanto na cronologia do Word.

Validação local: `pnpm lint` e `pnpm typecheck` passaram. As suítes de core
(311), db (38), web (274) e golden (8) passaram. No worker, os testes pesados
de DOCX passaram com o tempo-limite ampliado (119/119); na rodada paralela,
falharam apenas por tempo. As novas regras não geraram nenhum aviso nas
quatro planilhas do repositório. Os dados da revisão de 13/11/2026 também não
geraram aviso.

## Fidelidade ao Word anotado do cliente em 09/12/2026

O cliente reprovou o BQS do MV LOCARNO. O relatório trazia frases que não
existem no modelo dele, como "Cargo route", "Bunkering commenced", "The vessel
{nome}" e "Surveyor's final remarks". Também usava datas `DD/MM/YYYY` no lugar
de "May 10th", omitia o "h" dos horários e escrevia "bound for" no lugar de
"bound to". A causa estava nos scripts que montaram os templates v2 e v3. Eles
reescreviam parágrafos inteiros com texto próprio em vez de copiar o Word
anotado. O mapeamento das células estava quase todo correto. A IA da revisão
não escreve texto no relatório. O diagnóstico completo está em
`docs/project/2026-12-09-diagnostico-esteira-relatorios.md`, no checkout
principal.

- [x] T-024 Reconstruir o BQS como v5 a partir do Word anotado do cliente.
  O texto fixo é copiado run a run, e só os trechos destacados viram campos.
- [x] T-025 Homologar no ambiente de destino e ativar a BQS v5. [Concluída em 28/12/2026](../025-homologacao-word/validation.md). Esta tarefa
  substitui a T-021, porque a v5 usa a mesma extração da v4.
- [x] T-026 Levar ao BQS v5 a trava do modelo do cliente antes do editor, como no
  Draft Survey e no MSC (implementação 023). A v3 e a v4 ficam como estão.

`scripts/build_bqs_template_v5.py` lê o Word anotado e confere o SHA-256
`2d847bfe…2a9a87`. O script segue o código de cores do cliente:

- amarelo: dado da planilha, vira campo;
- ciano: texto condicional, vira `cargo_direction` e `cargo_preposition`;
- vermelho: endereço de célula ou instrução, é removido.

O texto vai para o layout aprovado da v4, com os estilos, as tabelas nativas, o
sumário e as fotos preservados. A montagem falha se sobrar nota vermelha, dígito
fora de campo ou contagem de campos divergente. O script também grava
`templates/bqs.v5.model-text.json`, o texto esperado de cada parágrafo, usado
como oráculo do teste.

Decisões aplicadas conforme o modelo do cliente:

- Datas por extenso ("November 13th"), com ano só na capa.
- Horários com " h".
- Diferenças com sinal separado ("+ 6.231", "- 0.419").
- Temperatura da praça de máquinas sem casas fixas ("34 º C").
- Load gera "to load … bound to"; discharge gera "to discharge … loaded in".
- "VLSFO" e "Petrobras" ficam literais, como no Word.
- "Bunkering commenced" e as observações finais saem do texto.
- As tabelas nativas e as linhas de calado permanecem, porque o modelo traz
  essas tabelas coladas como imagem.

O modelo traz em 5.2 o texto "at {início} h at {término} h". Foi reproduzido
literalmente e precisa ser confirmado com o cliente.

A spec v5 (`scripts/build_bqs_spec_v5.py`) é a v4 com `version: 5`. A única
mudança é tirar as casas decimais fixas de `Capa!C53:C54`. A migration `0034`
cadastra a v5 sem alterar `active_spec_id` nem os relatórios existentes.

Validação local:

- LOCARNO, planilha de 08/12, com o LibreOffice e o Poppler da imagem
  `naabsa-audit-worker:local`: 138 campos, auditoria de cálculo sem
  pendências, sumário paginado e validado em 6 páginas.
- `bqsV5Fidelity.test.ts` (19 testes) confere:
  - cada parágrafo do modelo, literal e na ordem;
  - o documento gerado contra o modelo;
  - as frases proibidas;
  - carga e descarga;
  - datas, sinais e ausências.
- `pnpm lint`, `pnpm typecheck`, core (312), db (39), web (274), golden (8) e
  `pnpm check:specs` passaram.
- Worker: 356 testes passaram com dois processos em paralelo. Na rodada
  totalmente paralela, testes de MSC e Draft não alterados falharam só por
  tempo-limite. Isolados, passaram.

## Trava do modelo do cliente no BQS v5 — 10/12/2026

O BQS v5 passa a ter a mesma conferência por relatório que o Draft Survey e o MSC
(implementação 023). Antes, só havia o teste de fidelidade em desenvolvimento
(`bqsV5Fidelity.test.ts`). Nada muda para a v3 ativa nem para a v4: a trava e a
revisão só valem com o template na versão 5 ou maior.

- **Revisão dos dados** (`client-model-fields.ts`, via `validate()` e o avanço das
  fotos): na v5, campo que o Word imprime e está vazio é erro bloqueante, com a célula
  de origem. A lista cobre o texto do cliente, a capa e os contatos, as linhas de calado
  e as tabelas de densidade. Passam a ser exigidos, por exemplo, cliente, operador,
  fornecedor, inspetor da barcaça, horário de término das sondagens, temperaturas da
  praça de máquinas, as quatro linhas de calado, calibrações e lacres.
- **"—" legítimo**, decidido por `bqsClientModelConditions`:
  - sem a declaração do inspetor da barcaça (planilha antiga de oito tanques ou célula
    vazia), declaração e diferença saem "—". A diferença só é exigida quando há
    declaração;
  - sem a operação de carga (`Capa!C27`), a frase de rota sai com "—" no lugar de
    "load … bound to" / "discharge … loaded in". A revisão só avisa; a frase é completada
    no editor;
  - fluxômetro sem leitura continua "Out of order", sem bloqueio.
- **Trava do Word montado** (`clientModelGate.ts`, no job `build_working_docx` e no
  refresh de fotos): o oráculo `bqs.v5.model-text.json` é convertido para o formato
  comum (`{campo}` vira `{*}`, texto normalizado). Os contatos entram depois da linha do
  porto na capa. As áreas de foto ficam de fora: todas são opcionais e, vazias,
  mostram "—". As notas vermelhas do Word do BQS ("(Vessel L84)", "Obs.:") contam como
  resto de anotação. O job decide pela versão do template (`clientModelFor`), não só
  pelo tipo. O oráculo passou a ser copiado na imagem do worker.
- **Planilha real**: `tests/fixtures/planilhas/bqs/bqs.real.v4.xlsx` é a amostra
  atualizada do cliente anonimizada por `scripts/build_bqs_real_fixture.mjs`. A
  extração v5 é idêntica à da original, exceto pelos dez campos anonimizados.

Validação local:

- **Amostra como veio**: para na revisão (`barge_flowmeter_calibration`, `client`,
  `operator`, `barge_thermometer_calibration`, `barge_thermometer_seal`) e na trava
  ("Messrs. —", "Calibration date…: —", "Number – — / Calibration – —").
  Completa, passa em descarga, em carga e sem declaração do inspetor. Com operação
  desconhecida, passa com aviso.
- **Campo a campo** (amostra completa, e sem declaração nos campos da barcaça):
  nenhum campo passa na revisão e é recusado pela trava. A revisão é mais rígida em
  16 campos que a spec já exige (contrato da extração v4) e o Word v5 não imprime:
  `vessel_name`, `fuel_grade`, `survey_location`, `chief_engineer`,
  `barge_delivered`, `survey_date` e os horários de reunião, chegada da barcaça,
  abastecimento e desembarque do Time Log.
- **Mutação revertida**: com "Total quantity supplied as per the vessel’s tanks"
  trocada no `bqs.v5.clean.docx`, a trava recusou citando `#39`. Revertido pelo git
  (SHA-256 `ac5345a0…` conferido), o mesmo teste passou. O teste automatizado repete a
  prova com essa linha e com uma frase do parágrafo de embarque (`#14`).
- O LOCARNO (planilha de 08/12, fora do repositório) para na revisão e na trava nos
  mesmos três dados que a planilha não traz: termômetro do overflow, calibração do
  fluxômetro e calibração do termômetro.
- `pnpm lint`, `pnpm typecheck`, `pnpm test` (core 317, db 39, web 276, worker 404 com
  `--maxWorkers=2`), `pnpm test:golden` (8) e `pnpm check:specs` passam. O teste "a v5
  lê a planilha exatamente como a v4" passou a separar a leitura (idêntica) das
  exigências novas da revisão da v5.

Decisões a confirmar com o cliente:

- calibração e lacre do fluxômetro são exigidos mesmo com "Out of order";
- linhas de calado, fornecedor e inspetor da barcaça passam a ser exigidos;
- operação desconhecida segue para o editor com "—" na frase de rota, em vez de bloquear.
