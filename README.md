# Naabsa Survey

Aplicação interna para transformar planilhas de inspeção em relatórios **Draft Survey**
(carga/descarga), **MSC** e **BQS**. Lê arquivos `.xlsx` e `.xlsm` de acordo com o
modelo selecionado. A extração usa os resultados de fórmulas gravados no arquivo.
O VBA da planilha não é executado.

A [implementação 024](implementation/024-relatorios-deterministicos/spec.md) usa regras
determinísticas nos dados, na montagem e na conferência do documento. A IA é opcional
e limitada à classificação das fotos processadas. O operador pode baixar um rascunho
em Word durante a revisão, antes de abrir o editor. Consulte as
[opções de recuperação](docs/OPERACAO.md#recuperar-um-relatório) e a
[validação local](implementation/024-relatorios-deterministicos/validation.md).

As correções da auditoria de setembro estão na [implementação 015](implementation/015-correcao-integrada/spec.md).
Consulte as [evidências de validação](implementation/015-correcao-integrada/validation.md)
e as [instruções para atualizar o ambiente](docs/CORRECOES_015.md) antes de publicar.

## Estrutura e funcionamento

- `apps/web`: Next.js 15 / React 19, telas, APIs e host WOPI.
- `apps/worker` processa a fila, as imagens e a montagem e conversão do documento.
- `packages/report-docx` preenche os mesmos modelos Word no servidor web e no worker.
- `packages/core`: extração e validação em TypeScript, sem dependência do Next.js.
- `packages/db`: schema Supabase, RLS, migrations e testes SQL.
- `tests/golden`: conteúdo e contrato estrutural dos documentos DOCX gerados.

O Supabase fornece Auth, Postgres e o bucket privado `reports`. O worker monta o DOCX
inicial e o Collabora o edita via WOPI. Cada salvamento publica uma nova versão.
A aprovação fixa os bytes usados para gerar o PDF. O worker pode usar o Collabora
para converter o arquivo e recorrer ao LibreOffice local em caso de falha.

## Desenvolvimento

Requer Node **22 ou superior** (desenvolvimento validado com 24), pnpm 11,
Supabase de testes e LibreOffice. O editor também requer Collabora.

```bash
pnpm install
pnpm --filter @naabsa/worker diagnose
pnpm --filter @naabsa/web dev
pnpm --filter @naabsa/worker dev
```

Execute web e worker em terminais separados. Preencha as variáveis da raiz conforme
[.env.example](.env.example). Scripts locais usam **ambiente do processo > `.env.local` > `.env`**.
Reinicie ambos depois de mudar a configuração. O diagnóstico informa presença e validade
das variáveis sem imprimir segredos nem chamar o provedor de IA.

Containers recebem variáveis da plataforma; o Compose usa `.env` e não carrega
`.env.local` automaticamente. Não copie credenciais de produção para o ambiente de testes.

## Verificação

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm test:golden
pnpm check:specs
pnpm build
pnpm test:flow
```

Os testes padrão usam memória e mocks, incluindo SQL no PGlite. Não acessam Supabase
externo. O golden confere conteúdo e estrutura do DOCX (página, estilos, cabeçalho,
rodapé e ausência das marcações do modelo); a comparação raster do PDF continua sendo
um aceite visual separado.
O teste `test:flow` requer o build e o Chromium do Playwright instalado.
Ele usa serviços simulados em loopback e mantém evidências locais em `tmp/report-flow`.
Os testes contra Supabase, HEIC e LibreOffice têm requisitos próprios,
descritos em [CORRECOES_015.md](docs/CORRECOES_015.md).

## Operação

O [Compose](docker-compose.yml) declara app, worker, Caddy e Collabora.
`GET /api/health` verifica que o app responde. Para um administrador ativo,
`GET /api/health/ready` verifica também worker/fila, bucket privado e discovery do Collabora.

- [Operação, filas e backup](docs/OPERACAO.md)
- [Deploy no EasyPanel](docs/DEPLOY_EASYPANEL.md)
- [Auditoria e plano C01–C15](docs/project/repository-analysis.md)
- [Histórico das implementações](implementation/README.md)
- [Requisitos originais](PRD.md) e [convenções](CLAUDE.md)
