# 024 · Verificação local e roteiro de homologação

Execução local em 28/12/2026, baseada em `01151c2`. Os dados do usuário e os arquivos gerados ficam fora do Git. A aplicação web compilada foi exercitada com Chromium. O teste de fila usa PostgreSQL descartável, pg-boss e o worker do projeto. O LibreOffice local gerou os PDFs. O teste simula Supabase Auth, REST e Storage em loopback. O Collabora fica intencionalmente indisponível no ensaio de recuperação.

## Resultados

| Verificação | Evidência local |
| --- | --- |
| Instalação, lint, tipos, compilação | `pnpm install --frozen-lockfile --prefer-offline`, `pnpm lint`, `pnpm typecheck` e `pnpm build` passaram. |
| Contratos e arquivos de referência | `pnpm check:specs` consistente e oito testes em `pnpm test:golden` passaram. As duas linhas alteradas no texto de referência do Draft foram revisadas individualmente. |
| Suíte geral | `pnpm test` com foto HEIC real passou nos 1.103 testes. Foram 324 do motor, 39 do banco, 323 do web e 417 do worker. Os seis testes opcionais do LibreOffice passaram à parte. Com os oito testes de referência, o total foi de 1.117. |
| Conversão local | Seis testes com LibreOffice real passaram. Incluem contatos longos, fotos, sumário, quebras de página e conversão após indisponibilidade remota. |
| Fila e editor indisponíveis | Botão de download e descrição do rascunho em 1280 × 720 e 1490 × 950, edição manual em sequência, zero, rejeição de planilha inválida sem perda de correções, download de rascunho na revisão e nas fotos, Word salvo, bloqueio de edição concorrente, nova versão e acesso à anterior, download após aprovação e retenção. |
| XLSM de teste | 82 campos e tabelas preservados na cópia sem VBA, 11 avisos e nenhum erro impeditivo. O Word tem 63 componentes internos idênticos em duas execuções. A comparação das quatro páginas renderizadas do PDF foi idêntica pixel a pixel. A planilha original ficou intacta. |
| Draft Survey em fundeio | Planilha de referência com `Capa!C31 = Inner Anchorage`, terminal e berço vazios, sem fase intermediária. Cinco páginas, sem afirmar leitura de terra, barco ou bordo de atracação. |
| Draft Survey com participantes sem peso | Em `DS FINAL`, B49 e B50 identificam os representantes e J49 e J50 ficam em branco. Dois avisos. Os pesos informados na fase intermediária permanecem presentes. As duas linhas ausentes ficam fora da etapa final, sem peso fictício ou erro de fidelidade. Seis páginas. |
| BQS | Versões 3 e 5 com a planilha expandida. O PDF da v3 tem cinco páginas e o da v5 tem seis. A v3 também mantém a leitura original de oito tanques nos testes. O mapeamento de todas as fontes, as declarações e diferenças por fase e as quatro tabelas foram comparados com o contrato v4. Com dez tanques, a v3 usa o mesmo Word com quatro campos que substituem os traços de abertura e fechamento. |
| Fidelidade da entrega | Nos ensaios com fila, o download do Word aprovado é idêntico ao salvo e o PDF final é idêntico à prévia da revisão. O teste confere a exibição no visualizador e a integridade dos downloads. |

Durante uma execução simultânea à compilação, sete testes de montagem MSC excederam o limite de cinco segundos. A suíte do worker passou a executar no máximo quatro arquivos de teste por vez. Os prazos e as asserções foram preservados. A repetição da suíte completa passou. Após o último ajuste na apresentação do botão, a suíte web, o build e os testes de navegador foram executados novamente.

As medidas de comparação da MSC dizem respeito ao conteúdo. Metadados de empacotamento ZIP e horários do conversor podem alterar os bytes entre emissões independentes.

## Reprodução

Na raiz do monorepo, use a versão de pnpm de `package.json`. Para o teste de navegador, instale o Chromium completo do Playwright. A variante headless shell não inclui o leitor de PDF.

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm lint
pnpm typecheck
pnpm test
pnpm test:golden
pnpm check:specs
pnpm build
pnpm test:flow
```

Com a fila desligada, `pnpm test:flow` usa uma cópia de teste, aplica correções no navegador e testa o acesso ao Word em falhas. Para testar a emissão real, execute como usuário comum com LibreOffice e os utilitários de PDF do worker disponíveis. Configure `REPORT_TEST_PG_BIN` com o caminho absoluto da pasta com `initdb`, `pg_ctl` e `postgres`. O script usa banco temporário com senha aleatória, porta local livre e nenhum acesso à `DATABASE_URL` da aplicação. Diretórios, serviços e dados de produção não participam do teste.

- Em `REPORT_FLOW_CASE`, selecione `msc`, `anchorage`, `parties`, `bqs` ou `bqs-v3`. Execute `pnpm test:flow` uma vez para cada cenário. O padrão é `msc`.
- Para preservar o conteúdo de um arquivo de teste MSC sem aplicar os ajustes da amostra, use a fila local, selecione `msc` e execute `node scripts/verify-report-flow.mjs "caminho/para/teste.xlsm"`.
- Se os executáveis não estiverem no PATH, informe `SOFFICE_PATH`, `PDFTOTEXT_PATH` e `PDFTOPPM_PATH`, conforme a instalação. Para HEIC, defina `HEIC_FIXTURE` e `HEIF_CONVERT_BIN`.
- Para a integração nativa, defina `RUN_LO_TESTS=1`, deixe as URLs do Collabora vazias e use um perfil LibreOffice de teste. Execute `pnpm --filter @naabsa/worker exec vitest run src/lib/soffice.integration.test.ts src/lib/buildDocxMsc.integration.test.ts --maxWorkers=1 --minWorkers=1`.
- O diretório ignorado `tmp/report-flow/<cenário>` recebe documentos, capturas e logs para diagnóstico. Trate o conteúdo como privado. Para conferir o empacotamento standalone use `USE_STANDALONE=yes` com um build que preserve links do monorepo. A execução Windows usou uma cópia local com junções para os módulos empacotados.

## Homologação conectada pendente

- [ ] Usar web e worker desta mesma revisão. Seguir o [roteiro de publicação](../../docs/DEPLOY_EASYPANEL.md) e conferir os modelos ativos no ambiente de destino.
- [ ] Reabrir as duas vistorias originais das capturas de tela, comparar os dados, fotos e textos com o operador e conferir os downloads. Os testes locais reproduzem as condições descritas nas imagens a partir de planilhas de referência.
- [ ] Validar permissões entre usuários, armazenamento privado, bloqueio e salvamento em um Collabora conectado. Testar nova edição, revisão de fotos, cópia anterior e reabertura após falha de fila.
- [ ] Confirmar com o responsável os avisos da XLSM de teste e os anexos do atendimento antes de qualquer emissão externa.

Não houve publicação, alteração de dados de produção, ativação de modelo ou chamada a um provedor externo de IA. Consulte também o [guia do operador](../../docs/OPERACAO.md).
