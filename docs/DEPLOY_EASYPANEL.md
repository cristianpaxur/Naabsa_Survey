# Deploy no EasyPanel (GitHub + Dockerfile)

> Guia de deploy do Naabsa Survey no **EasyPanel** a partir do **GitHub**, com build
> por **Dockerfile**. Complementa o [OPERACAO.md](./OPERACAO.md) (runbook geral).
> Para deploy "cru" via `docker compose` (com Caddy), ver o OPERACAO.md §3.

## Visão geral

São **três serviços** no mesmo projeto: web e worker buildados do mesmo repositório
e um serviço Collabora CODE para o editor. Para a atualização 015, siga também
[CORRECOES_015.md](./CORRECOES_015.md), incluindo migrations antes de iniciar a versão nova.

| Serviço EasyPanel | Dockerfile | Domínio | Papel |
|---|---|---|---|
| **web** | `Dockerfile.web` (na raiz) | sim (público) | Next.js — UI, API, server actions |
| **worker** | `Dockerfile.worker` (na raiz) | **não** | pg-boss — fotos, Word, PDF, prints e retenção |
| **collabora** | imagem Collabora CODE homologada | sim (editor) | LibreOffice no navegador / WOPI |

- **Supabase** (gerenciado, nuvem): Postgres (+ pg-boss), Auth, Storage. Não é serviço do EasyPanel.
- **Proxy/TLS**: o **EasyPanel cuida** (Traefik + Let's Encrypt). **Não** use o `Caddyfile`/serviço Caddy aqui — ele é só para o deploy via `docker compose`.
- **Contexto de build = raiz do repositório.** Os Dockerfiles ficam **na raiz**
  (`Dockerfile.web` / `Dockerfile.worker`) justamente por isso — eles copiam
  `pnpm-lock.yaml`, `pnpm-workspace.yaml` e `packages/` a partir da raiz. ⚠️ No serviço,
  deixe o **Source Path / subpasta VAZIO** (raiz). Se setar `apps/web`, o contexto vira
  `apps/web` e o build falha com `COPY ... not found` (ver Troubleshooting).

---

## Pré-requisitos

1. Repositório no GitHub conectado ao EasyPanel (GitHub App do EasyPanel autorizado).
2. Projeto Supabase criado, com o bucket `reports` (privado) e o schema aplicado (ver **Migrações**).
3. Um domínio/subdomínio apontando para o servidor do EasyPanel (ex.: `relatorios.suaempresa.com`).

---

## Serviço 1 — `web`

**Create Service → App.**

- **Source**: GitHub → seu repo → branch `main`. **Path/subpasta = VAZIO** (raiz — não `apps/web`!).
- **Build**: Method = **Dockerfile**. *Dockerfile Path* = `Dockerfile.web`.
- **Environment** (aba Environment) — variáveis de **runtime**:
  ```
  SUPABASE_URL=https://<projeto>.supabase.co
  SUPABASE_ANON_KEY=<anon key>
  SUPABASE_SERVICE_ROLE_KEY=<service role key>
  DATABASE_URL=postgresql://postgres.<ref>:<senha-URL-encodada>@<host>:5432/postgres
  COLLABORA_URL=https://editor.suaempresa.com
  WOPI_PUBLIC_URL=https://relatorios.suaempresa.com
  WOPI_TOKEN_SECRET=<segredo-aleatorio-com-pelo-menos-32-caracteres>
  ```
  > ⚠️ Devem chegar ao **`process.env`** do container. No EasyPanel, **NÃO** use o modo
  > "Create env file" (isso só grava um arquivo `.env`, que o app não lê) — deixe como
  > variáveis de ambiente normais. Cole **só pares `CHAVE=valor`** (sem comentários).
  >
  > A config pública (URL + anon key) é lida em **runtime** e injetada no browser pelo
  > próprio app (`lib/supabase/config.ts`) — **não** precisa de `NEXT_PUBLIC_*` nem de build-arg.
- **Domains**: adicione o domínio → **Port `3000`**. TLS é automático.
- **Health check** (se disponível): `GET /api/health` na porta `3000`.

> A `service_role` fica só no servidor (server actions / rotas API). Nunca é exposta ao browser.

---

## Serviço 2 — `worker`

**Create Service → App.**

- **Source**: o mesmo repo/branch. **Path/subpasta = VAZIO** (raiz).
- **Build**: Method = **Dockerfile**. *Dockerfile Path* = `Dockerfile.worker`.
  > O build instala **LibreOffice** (Writer+Calc) — é uma imagem maior e o build leva alguns minutos.
- **Environment**:
  ```
  SUPABASE_URL=https://<projeto>.supabase.co
  SUPABASE_SERVICE_ROLE_KEY=<service role key>
  DATABASE_URL=postgresql://postgres.<ref>:<senha-URL-encodada>@<host>:5432/postgres
  APP_BASE_URL=http://web:3000
  # IA opcional somente para classificação de fotos processadas
  AI_ENABLED=false
  AI_PROVIDER=anthropic
  # ANTHROPIC_API_KEY=...   (se anthropic)
  # OPENAI_API_KEY=...      (se openai)
  ```
  - **`APP_BASE_URL`** = URL **interna** do serviço web. No EasyPanel, serviços do
    mesmo projeto se enxergam pelo **nome do serviço** → se o serviço web se chama
    `web`, use `http://web:3000`. (Só serve para o worker buscar o logo do PDF; se
    falhar, o PDF sai sem logo, sem quebrar.)
  - `SOFFICE_PATH` / `LO_PROFILE_DIR` **não** precisam ser setados — o Dockerfile já
    aponta o LibreOffice e define `LO_PROFILE_DIR=/tmp/naabsa-lo`.
- **Sem domínio** (é um worker de fila).
- **Recursos**: reserve **≥ 1–2 GB de RAM** (LibreOffice headless é o maior consumidor).

---

## Variáveis de ambiente — resumo

| Variável | web | worker | Quando | Observação |
|---|:---:|:---:|---|---|
| `SUPABASE_URL` | ✅ | ✅ | runtime | server-side + injetado no browser |
| `SUPABASE_ANON_KEY` | ✅ | — | runtime | público; injetado no browser em runtime |
| `NEXT_PUBLIC_SUPABASE_URL` / `_ANON_KEY` | (opc) | — | dev | só conveniência no dev local; produção usa os de cima |
| `SUPABASE_SERVICE_ROLE_KEY` | ✅ | ✅ | runtime | admin; nunca no browser |
| `DATABASE_URL` | ✅ | ✅ | runtime | pg-boss; ver **pooler/senha** abaixo |
| `APP_BASE_URL` | — | opcional | runtime | fallback do logo; o padrão vem empacotado |
| `AI_ENABLED`/`AI_PROVIDER`/`AI_MODEL` | — | ✅ | runtime | IA opcional só em fotos (desligada por padrão) |
| `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` | — | ✅ | runtime | conforme o provedor, se IA on |
| `COLLABORA_URL` / `WOPI_PUBLIC_URL` / `WOPI_TOKEN_SECRET` | ✅ | — | runtime | editor, endereço de retorno e assinatura WOPI |

`NODE_ENV=production` já é definido pelos Dockerfiles.

### `DATABASE_URL` — pooler e senha (atenção)

- Use o **Session Pooler** do Supabase (**porta `5432`**), não o transaction pooler (`6543`)
  — o pg-boss mantém conexões/notificações.
- O pooler de sessão limita a ~**15 conexões**. Os pools já estão dimensionados:
  worker `max: 8`, web `max: 2`.
- **Senha com `#`, `@`, `$`, `/` deve ser URL-encodada** na string (ex.: `#`→`%23`).
  Senão o `pg-boss` quebra com `ERR_INVALID_URL` e **nenhum job roda**.

---

## Serviço 3 — `collabora`

Configure um serviço de imagem Collabora CODE com versão homologada, porta interna
9980 e domínio próprio do editor. O proxy deve encaminhar WebSockets e rotas
`/browser`, `/hosting` e `/cool`. Configure `aliasgroup1` com a URL pública WOPI do app,
credenciais administrativas próprias e terminação TLS coerente com o proxy.
Use o bloco `collabora` do Compose como referência de variáveis, avaliando separadamente
as permissões de container da plataforma. As concessões para WSL2 no Compose não são
uma configuração de segurança já homologada para produção.

Confirme que o app alcança `/hosting/discovery` do Collabora e que o Collabora alcança
`WOPI_PUBLIC_URL`. Esse caminho de rede precisa funcionar nos dois sentidos.

## Migrações e seed

O EasyPanel não roda migração sozinho. Aplique o schema e o spec **antes do 1º uso**,
de uma máquina com o repo e o `DATABASE_URL` de produção:

```bash
# na raiz do repo, com DATABASE_URL apontando para a produção:
DATABASE_URL="postgresql://...:5432/postgres" pnpm --filter @naabsa/db migrate
```

> O spec ativo fica versionado e imutável em `report_specs`. Reaplique `migrate` a cada
> deploy que traga novas migrações (idempotente).
> As migrations atuais já incluem specs reais. Seeds de demonstração são somente para
> ambiente descartável; não os reaplique sobre dados de produção.

---

## Deploy e atualização

1. Valide a revisão em homologação; faça backup e pare web/worker antigos para migrations.
2. Aplique migrations, configure o runtime e faça deploy de web e worker da mesma revisão.
3. Confira Collabora, logs e `/api/health/ready` autenticado como administrador ativo.

### Atualização 024

A mudança não cria migração nem ativa um novo modelo. Compile **web e worker do mesmo commit**, com `packages/report-docx` e `templates` no contexto. Verifique o conteúdo do standalone do Next e o LibreOffice e o Poppler no worker. Se usar conversão remota, configure `COLLABORA_CONVERSION_URL` com a base interna do Collabora acessível pelo worker. O LibreOffice local atende falhas da conversão remota.

Faça a troca coordenada com o envio de relatórios pausado. Aguarde os trabalhos ativos de geração e encerre os consumidores antigos antes de disponibilizar a nova web. O worker atualizado não consome `ai_review`. Confira se há mensagens antigas pendentes sem reativar a análise por IA. As prévias novas carregam a revisão do Word e as planilhas novas são versionadas. Não misture os serviços antigos com esses novos formatos.

Em homologação, teste primeiro **Tentar de novo** nos relatórios que falharam antes de abrir o editor. O [guia de recuperação](OPERACAO.md#recuperar-um-relatório) explica quando criar outra versão ou substituir a planilha. Para voltar à versão anterior, pare os serviços juntos, preserve banco e arquivos e confira a compatibilidade de relatórios enviados desde a atualização. A versão antiga pode procurar apenas os caminhos fixos da planilha e da prévia. Não sobrescreva insumos, edições ou PDFs aprovados.

---

## Checklist do 1º deploy

- [ ] Migrações aplicadas no banco correto; specs ativas presentes.
- [ ] `web`: variáveis de runtime preenchidas; deploy verde (sem secrets no build).
- [ ] `worker`: deploy verde; logs mostram `worker pronto` e o cron `retention_purge` agendado.
- [ ] Domínio do `web` com **TLS válido** (cadeado) e `GET /api/health` → `{"status":"ok"}`.
- [ ] `APP_BASE_URL` aponta para o `web` interno (PDF sai **com** logo).
- [ ] **Login** funciona com config pública injetada em runtime.
- [ ] Collabora abre o Word, salva e permite aprovar a versão editada.
- [ ] Fluxo feliz E2E: criar → upload planilha → revisar → fotos → aprovar → **PDF gerado e baixável**.
- [ ] As chamadas novas `ai_call` limitam-se a `photo_classify`. Geração sem IA também conferida.

---

## Troubleshooting

### `COPY ... "/pnpm-lock.yaml": not found` (ou `packages/...`, `apps/...`) no build

O **contexto de build está errado** — apontando para `apps/web` em vez da raiz. Confirme
na última linha do log: o argumento final do `docker buildx build` (o contexto) deve
terminar em `.../code` (raiz), **não** em `.../code/apps/web`.

**Causa:** o **Path** (subpasta do app) do serviço foi setado como `apps/web` — isso vira
o contexto. Os Dockerfiles são de **monorepo** e copiam `pnpm-lock.yaml`/`packages/` da raiz.

**Correção:** no serviço → **Source → Path/subpasta = VAZIO** (raiz) e **Build → Dockerfile
Path = `Dockerfile.web`** (o Dockerfile fica na raiz justamente por isso). Idem worker:
`Dockerfile.worker`. Salve e **rebuild**. Confirme no log que o contexto (último argumento
do `docker buildx build`) termina em `.../code`, não em `.../code/apps/web`.

### `Your project's URL and Key are required` / `[env] variáveis ausentes` / login não abre

As envs **não chegaram ao `process.env`** do container (o app lê de lá em runtime). Causas:
- **"Create env file" ligado** → só grava um arquivo `.env`, que o app **não** lê. Use
  variáveis de ambiente normais (process.env), sem esse modo.
- **Comentários/linhas inválidas** coladas junto → deixe só pares `CHAVE=valor`.
- **Não redeployou** após salvar as envs → mudança de env exige **rebuild/restart**.

Confirme `SUPABASE_URL` e `SUPABASE_ANON_KEY` setadas — o app injeta a config pública no
browser sozinho (não precisa de `NEXT_PUBLIC_*` nem de build-arg).

## Por que **não** usar o Caddy aqui

O `Caddyfile` e o serviço `caddy` do `docker-compose.yml` existem para o deploy **manual**
via `docker compose` num VPS. No EasyPanel, o **Traefik** já faz reverse proxy + TLS +
headers de borda. Os headers de segurança da aplicação continuam vindo do `next.config.ts`
(CSP/HSTS em produção). Subir o Caddy junto causaria conflito de proxy.
