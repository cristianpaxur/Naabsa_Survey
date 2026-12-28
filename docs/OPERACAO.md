# Operação — Sistema de Relatórios Automatizados Naabsa

> Runbook de operação e checklist de deploy (implementação 010/T-011, RNF-05).
> Fonte de verdade dos requisitos: [PRD.md](../PRD.md).

> Atualização 015: siga primeiro [CORRECOES_015.md](./CORRECOES_015.md) para migrations,
> configuração e aceite. As verificações locais não representam deploy concluído.

## 1. Arquitetura em produção

| Serviço | Imagem/origem | Papel |
|---|---|---|
| `app` | `apps/web` (Next.js standalone) | UI + rotas/API + server actions |
| `worker` | `apps/worker` (tsx) | pg-boss, fotos, Word, PDF, prints e retenção |
| `caddy` | `Caddyfile` | reverse proxy + TLS automático + headers |
| `collabora` | Collabora CODE | editor Word no navegador; lê e grava via WOPI no app |
| Supabase (gerenciado) | nuvem | Postgres (+ pg-boss), Auth, Storage (bucket `reports`) |

Tudo orquestrado por `docker-compose.yml`. O worker exige **LibreOffice** (Writer+Calc)
— já instalado no `Dockerfile.worker` — para gerar o `.docx`→PDF e os prints das abas.

## 2. Variáveis de ambiente (`.env`)

Copie `.env.example` → `.env` e preencha. Nunca commitar o `.env`.
Scripts locais usam processo > `.env.local` da raiz > `.env`. Compose usa `.env`;
EasyPanel injeta variáveis no processo. Reinicie web e worker após alterações.

| Variável | Onde | Obrigatória | Notas |
|---|---|---|---|
| `SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_URL` | app+worker | sim | URL do projeto |
| `SUPABASE_ANON_KEY` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` | app | sim | cliente (browser) |
| `SUPABASE_SERVICE_ROLE_KEY` | app(server)+worker | sim | admin; **nunca** ao browser |
| `DATABASE_URL` | app+worker | sim | Postgres do Supabase (pg-boss). **Senha com `#@$` deve ser URL-encodada** |
| `APP_BASE_URL` | worker | não | fallback do logo; o logo padrão é empacotado no worker |
| `SOFFICE_PATH` | worker | não | default detecta `soffice` no SO |
| `LO_PROFILE_DIR` | worker | não | perfil do LibreOffice; container usa `/tmp/naabsa-lo` |
| `AI_ENABLED` | worker | não | `false` por padrão. `true` permite sugerir posições e sinalizar problemas de qualidade das fotos |
| `AI_PROVIDER` | worker | não | `anthropic` (default) ou `openai` |
| `AI_MODEL` | worker | não | override; default por provedor (anthropic `claude-sonnet-4-6`, openai `gpt-4o`) |
| `ANTHROPIC_API_KEY` | worker | se `AI_PROVIDER=anthropic` | chave da API Anthropic |
| `OPENAI_API_KEY` | worker | se `AI_PROVIDER=openai` | chave da API OpenAI |
| `APP_DOMAIN` | caddy | prod | vazio = HTTP `:80` (local); domínio = TLS automático |
| `CADDY_HTTP_PORT` / `CADDY_HTTPS_PORT` | caddy | não | portas publicadas no host |
| `COLLABORA_URL` | app | sim | URL para discovery do editor |
| `WOPI_PUBLIC_URL` | app | sim | endereço do app alcançável pelo Collabora |
| `WOPI_TOKEN_SECRET` | app | sim | segredo aleatório, mínimo 32 caracteres em produção |
| `COLLABORA_ALIASGROUP` | Collabora | sim | URL WOPI autorizada |

## 3. Deploy

> **EasyPanel (GitHub + Dockerfile):** caminho recomendado — ver
> [DEPLOY_EASYPANEL.md](./DEPLOY_EASYPANEL.md) (web, worker e Collabora, sem Caddy; o EasyPanel
> cuida do proxy/TLS). O passo a passo abaixo é o deploy **manual** via `docker compose`
> (com Caddy) num VPS.

```bash
# no VPS, na raiz do projeto, com .env preenchido:
docker compose build
docker compose up -d
docker compose ps        # app, worker, caddy "Up"
docker compose logs -f   # acompanhar boot
```

Antes de iniciar a versão nova, aplique `pnpm db:migrate` no ambiente identificado,
com web/worker antigos parados e backup disponível. O runner usa transação e ledger
de checksums. O spec ativo é versionado em `report_specs` (imutável).

### 3.1. Deploy da precisão decimal (`0019_report_number_formats.sql`)

Execute esta atualização na ordem abaixo. Não inicie web ou worker da nova versão
antes de concluir a migration.

1. Confirme no banco persistente de destino que ainda não existe um checksum
   registrado para `0019_report_number_formats.sql`:

   ```sql
   select name, checksum, applied_at
   from naabsa_internal.migrations
   where name = '0019_report_number_formats.sql';
   ```

   A consulta deve retornar zero linhas antes da primeira aplicação. Se retornar
   qualquer registro, aborte o deploy e reconcilie o histórico da migration; não
   sobrescreva o checksum nem execute uma versão diferente de `0019` sobre o banco.

2. Com backup disponível e web/worker antigos parados, execute `pnpm db:migrate` e
   confirme que `0019_report_number_formats.sql` foi registrada com sucesso.
3. Faça deploy de web e worker a partir do mesmo commit e só então inicie ambos.
4. Crie um relatório de smoke cuja planilha exiba, em campos numéricos distintos,
   `81.0`, `12.00` e `24.000`. Na revisão, confirme os mesmos zeros à direita.
5. Altere um desses valores na revisão para quatro casas decimais (por exemplo,
   `81.0000`), salve, recarregue a página e confirme que valor e representação
   persistiram.
6. Gere o DOCX e o PDF e compare os três valores originais e o valor editado com a
   revisão. As representações devem ser idênticas em todas as etapas.

**Rollback:** reverta web e worker juntos para o mesmo commit anterior, mas mantenha
as colunas JSONB `extracted_number_formats` e `operator_number_formats`. Não reverta
`0019` nem remova essas colunas; a versão anterior da aplicação pode ignorá-las e
uma remoção destruiria metadados de apresentação já persistidos.

Os passos 4–6 são o gate manual pós-deploy. Eles só devem ser executados no ambiente
publicado após autorização explícita de deploy; a verificação local não os substitui.

## Recuperar um relatório

1. **Planilha e revisão.** Abra o relatório existente. Salve os cálculos no Excel antes de enviar um `.xlsx` ou `.xlsm`. A aplicação usa o resultado de fórmula armazenado no arquivo e remove o VBA da cópia de trabalho. Se uma aba, a identificação do modelo ou a operação estiver errada, confira a mensagem de envio. Na revisão, **Substituir planilha** preserva a revisão se o arquivo for inválido. Uma troca concluída descarta as correções manuais dos campos e mantém as fotos. Confira se elas pertencem à mesma vistoria.
2. **Pendências.** Clique no campo na lista para corrigi-lo. Saia do campo ou pressione Enter para salvar. Limpar o campo e restaurar o original são ações diferentes. Confira os avisos, inclusive as medições ausentes. Falta de informação obrigatória impede a aprovação até a correção.
3. **Rascunho.** Em Revisão, Fotos ou em caso de falha do editor, baixe o rascunho Word com os dados salvos. Ele é marcado para revisão, sem fotos, prints nem edições livres do editor. Se o modelo não puder ser preenchido, a ficha editável em Word preserva os dados para conferência. Esses downloads não aprovam o relatório.
4. **Documento em edição.** Se o editor abrir, **Baixar Word** primeiro confirma o salvamento. Se ficar indisponível, baixe o último Word salvo. Uma sessão de edição ativa deve ser fechada antes de usar **Conferir Word salvo e gerar PDF**. Confira a prévia da versão indicada. Use **Baixar prévia** para abri-la no leitor de PDF se o visualizador do navegador não carregar. Se o arquivo estiver incompleto, gere a prévia de novo. Aprove explicitamente a versão conferida. Com a fila indisponível, mantenha a cópia Word e tente novamente quando o serviço voltar.
5. **Novas correções.** Se já houver um Word, baixe a versão salva e escolha **Criar nova versão do Word** antes de alterar os campos. A versão anterior fica acessível. As edições livres do Word antigo precisam ser reaplicadas. No Draft Survey também crie nova versão se a seleção de fotos mudou.
6. **Após a aprovação.** Se o PDF falhar, tente gerar novamente a partir da versão aprovada. Em **Histórico**, baixe o Word aprovado e o último PDF concluído inclusive depois da limpeza dos insumos, desde que os arquivos correspondentes estejam disponíveis.

No **Draft Survey**, escolha **Inner Anchorage** se for fundeio. Não preencha bordo fictício nem zero para representar quantidade desconhecida. Só as quantidades informadas de terceiros aparecem na fase correspondente.

Nos novos **BQS**, a versão 5 identifica as planilhas de oito e dez tanques. A calibração pode trazer N/A ou N/I. Confira todo aviso antes de emitir, inclusive os campos auxiliares que aparecem como “Not reported”. Confirme também o produto e o fornecedor mencionados no texto fixo do modelo. Os BQS anteriores conservam a versão de criação.

No **Draft Survey**, a capa continua na primeira página. As fotos Initial, Intermediate (quando existir) e Final ficam juntas logo antes de Attachment. Para aplicar esse formato a um Word já salvo, preserve uma cópia e siga o passo 5 acima.

No **BQS** legado, confira a aba `Barge` quando o fechamento for recusado. O modelo v3 aceita as planilhas originais de oito tanques e a planilha expandida. Na expandida, espere `AFTER RECEIVING` em B35 e `Total` em F30 e F49. A versão expandida também lê M32, M33, M51 e M52 para mostrar declarações e diferenças por etapa. O operador deve conferir os totais e manter os valores declarados separados dos medidos.

A partir da implementação 024, nenhuma planilha, texto de relatório ou miniatura de página é enviada a um provedor de IA pelo motor. Apenas fotos processadas podem gerar sugestões opcionais. Falta de chave, erro do provedor e sugestões antigas de revisão de dados não impedem o processamento. Os registros históricos permanecem consultáveis.

## 4. Filas e jobs (pg-boss)

Consumidos pelo `worker` (ver `apps/worker/src/index.ts`):

| Fila | Gatilho | Concorrência |
|---|---|---|
| `process_photo` | upload de fotos | 4 |
| `build_working_docx` | avanço para edição | 1 |
| `generate_pdf` | aprovação | 1 (LibreOffice) |
| `preview_pdf` | botão Preview | 1 (LibreOffice) |
| `render_sheets` | upload de planilha | 1 (LibreOffice) |
| `classify_photos` | pós-processamento de fotos (IA on) | 1 |
| `retention_purge` | **cron diário 03:00** | 1 |

> As chamadas ao LibreOffice são serializadas por um mutex em processo
> (`lib/soffice.ts`) — perfil de macro compartilhado.

## 5. Logs e diagnóstico

```bash
docker compose logs -f worker   # jobs (process_photo, generate_pdf, classify_photos, retention_purge)
docker compose logs -f app      # requisições/erros do Next
docker compose logs -f caddy    # TLS/proxy
```

Trilha de auditoria por relatório: tela **Histórico** (`/reports/[id]/history`) ou tabela
`audit_log` (inclui `ai_call`, `pdf_generated`, `retention_purged`, transições, overrides).

`pnpm --filter @naabsa/worker diagnose` confere configuração sem revelar chaves.
`/api/health` é liveness; `/api/health/ready`, para administrador ativo autenticado,
verifica worker/fila, bucket e discovery do Collabora. Não chama o provedor de IA.

## 6. Backup e restauração

- **Banco (Postgres/Supabase):** backups automáticos do plano Supabase (verificar retenção
  no painel). Para um dump manual: `pg_dump "$DATABASE_URL" > backup.sql`.
- **Storage (bucket `reports`):** contém planilhas, fotos e PDFs. A política de retenção
  (010/T-001) apaga aos 30 dias **fotos, planilhas, prints e prévias temporárias**, preservando os **PDFs finais**
  (novos arquivos `final-v{n}-r{revision}.pdf`) e o `.docx`. Versões Word e snapshots
  aprovados são preservados; monitore seu crescimento. Para backup do Storage, usar a CLI do Supabase ou snapshot
  do bucket conforme o plano.
- **Restauração:** restaurar o dump no Postgres + repovoar o bucket; reiniciar `docker compose`.

## 7. Rotação de segredos

1. Gerar nova chave no painel (Supabase service role / Anthropic).
2. Atualizar o `.env`.
3. `docker compose up -d --force-recreate app worker`.
4. Revogar a chave antiga.

## 8. Hardening aplicado (010/T-010)

- **Headers de segurança**: `next.config.ts` (CSP/HSTS em produção, `X-Content-Type-Options`,
  `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`) + reforço no `Caddyfile`.
- **Rate limit** de upload (planilha 10/min, fotos 20/min por usuário) → `429` em pt-BR;
  o cliente de fotos respeita `Retry-After` e retoma o lote.
- **Segredos** só via env; `service_role` nunca exposta ao browser; bucket privado (URLs
  assinadas ≤ 10 min).

## 9. Checklist de deploy (CA-007 — executar no VPS)

- [ ] `.env` completo e validado (sem segredos no git).
- [ ] `docker compose build` sem erros.
- [ ] `docker compose up -d`; `app`/`worker`/`caddy`/`collabora` "Up".
- [ ] Migrações aplicadas; spec ativo presente em `report_specs`.
- [ ] TLS válido para `APP_DOMAIN` (cadeado no navegador).
- [ ] Headers de segurança presentes (`curl -I https://<domínio>`).
- [ ] Fluxo feliz E2E no ambiente: criar → upload → revisar → fotos → aprovar → **PDF gerado e baixável**.
- [ ] Worker gera PDF (LibreOffice ok) e o cron `retention_purge` aparece agendado nos logs.
- [ ] RAM/CPU sob carga dentro do orçamento do VPS (observar durante um lote real).
- [ ] Com IA ligada, apenas a classificação das fotos gera eventos `ai_call` com finalidade `photo_classify`.
- [ ] Sem IA, o operador consegue distribuir as fotos manualmente e concluir o relatório.
- [ ] O Word aprovado e o PDF mais recente estão disponíveis pelo Histórico.
