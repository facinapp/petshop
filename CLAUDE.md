# facin.app · petshop

Agenda de banho e tosa, tutores, pets e carteira de vacina para pet shops. Um dos 20 apps da facin, vendido por assinatura no thelinkpays. Worker `facin-petshop`, D1 `db-petshop` (binding `DB`).

## Comandos

```bash
npm ci
npm test         # node --test com SQLite em memória; 71 testes em ~1,5 s
npm run build    # vite build, gera dist/
```

Não existe lint nem typecheck: `npx tsc --noEmit` falha no código atual (mais de 200 erros), então não serve de verificação. A prova de que uma mudança funciona é `npm test` e `npm run build` passando. O CI (`.github/workflows/ci.yml`) roda `npm test` em todo PR, mas **não roda o build**: rode `npm run build` à mão. O `guards.yml` audita dependências, não testa o app.

## Mapa

- `src/server/index.ts`: monta o app Hono (`createApp`) e a guarda de `/api/*`. A lista `ABERTO` e o prefixo `/api/public/` são as únicas rotas de API sem login. `/api/owner/*` passa por `requireOwnerStrict`, o resto por `requireOwner`.
- `src/server/routes/`: uma rota por área (`public`, `owner`, `auth`, `settings`, `suporte`, `thelinkpays`, `lembretes`, `mensagens`, `retencao`...).
- `src/server/lib/`: regras de negócio. `tenancy.ts` resolve o pet shop do pedido (`?tenant=`, depois header `x-facin-tenant`, depois `FACIN_TENANT_ID`, depois `default`), `auth.ts` e `owner-crypto.ts` validam o dono (o token carrega o tenant e tem de bater com o do pedido), `access.ts` valida o JWT do Cloudflare Access, `plano.ts`, `plano-config.ts` e `thelinkpays*.ts` cuidam do plano e do teto de 40 atendimentos.
- `src/server/schema.sql`: o schema inteiro. Os testes sobem este arquivo num SQLite em memória (`test-db.ts`).
- `src/server/migrations/`: migrações do D1 (`002-fase2.sql` a `004-plano.sql`), aplicadas à mão.
- `src/client/`: painel em Preact e Tailwind 4. `public/` são as telas sem login.
- `src/shared/`: código usado pelos dois lados.

Não há código morto, mas há documentação morta: o `README.md` (tudo antes da seção "Plano pago pelo thelinkpays"), `SECURITY.md`, `docs/screenshots/` e os modelos em `.github/` descrevem o "Studio OS" (Express, Docker, Stripe), que não existe neste repositório. O que vale é o Worker.

## Regras que não podem quebrar

1. **Toda query filtra `tenant_id`.** Cada pet shop cliente é um tenant dentro do mesmo D1. Um id que chega no corpo ou na URL (`tutor_id`, `pet_id`, `profissional_id`, `servico_id`...) é conferido contra o tenant antes de usar, e todo JOIN repete o filtro.
   Estado atual: o remarcar público grava `profissional_id` do corpo sem conferir o tenant (`routes/public.ts:291`), e vários JOINs não repetem `tenant_id` (`lib/bookings.ts:77-80`, `lib/lembretes.ts:94-97`, `routes/owner.ts:120-121`).
2. **Sem credencial válida, `/api/*` responde 401.** Não existe modo aberto. O PIN só é criado ou trocado por dono já logado. Login tem limite de tentativas e hash PBKDF2. O login Google verifica o token. Rota nova de API nasce protegida; só entra em `ABERTO` ou em `/api/public/` com motivo escrito no PR.
   Estado atual: nada disso está cumprido ainda. Sem Access configurado e sem PIN, `verifyOwner` e `requireOwnerStrict` devolvem o tenant sem credencial (`lib/auth.ts:219-221` e `255-258`). `/api/owner/setup` está em `ABERTO` e cria o PIN sem login (`index.ts:47`, `routes/owner.ts:41`). O `id_token` do Google só é decodificado, sem conferir assinatura (`routes/auth.ts:51` e `148`). Não há limite de tentativas e o hash é SHA-256 com sal (`lib/owner-crypto.ts:46-50`). `FACIN_OWNER_PIN`, se definido, vale para qualquer tenant (`lib/auth.ts:152-157`). Com Access válido, o tenant ainda vem do header (`lib/auth.ts:208-212`).
3. **Rota pública não devolve dado pessoal só com o telefone** e não dispara chamada ao thelinkpays.
   Estado atual: `GET /api/public/meus-agendamentos?telefone=` devolve os agendamentos de quem souber o telefone (`routes/public.ts:243-254`). Nenhuma rota pública chama o thelinkpays.
4. **O plano só muda pelo thelinkpays ou pelo suporte.** O dono não se promove sozinho. Hoje isso está cumprido: o plano só é gravado por `POST /api/suporte/plano` (header `x-facin-suporte` igual ao secret `FACIN_SUPORTE_TOKEN`) e pela sincronização com o thelinkpays.
5. **Segredos nunca entram no git**: `THELINKPAYS_SECRET`, `FACIN_JWT_SECRET`, `FACIN_SUPORTE_TOKEN` e `FACIN_OWNER_PIN` são secrets do Worker. `wrangler.toml` só leva vars públicas.

Mudança que encosta em auth, tenancy, cobrança ou rota pública vem com teste que prova a regra (por exemplo, o pet shop B tentando ler o pet shop A e recebendo 404 ou 401).

## Testes

Não há cliente de teste compartilhado. Cada arquivo monta o seu: `makeTestDb()` (`src/server/test-db.ts`) cria o banco em memória, `createApp()` cria o app, e o pedido vai por `app.request(path, init, { DB: db })` (veja `setup()` em `src/server/app.test.ts`). O tenant é escolhido pelo header `x-facin-tenant`. Os testes ficam em `src/server/*.test.ts` e `src/shared/*.test.ts`.

## Entrega

- Branch padrão: `main`. Segundo o README, **todo merge nela publica em produção** pelo Workers Builds. Por isso o trabalho termina em PR aberto com CI verde; merge e deploy são do Tales.
- Nunca rodar `wrangler deploy`, `wrangler d1 execute --remote` nem `wrangler secret` sem pedido explícito.
- Mudança de schema: `schema.sql` sozinho não altera o D1 de produção, que já tem dados. Inclua a migração em `src/server/migrations/` e diga no PR qual comando o Tales precisa rodar.
- Faça o que foi pedido. Não corrija, otimize nem estenda nada fora do pedido, a menos que o pedido não funcione sem isso; o que encontrar pelo caminho vai como nota no PR.
- Antes de dizer que terminou, rode `npm test` e `npm run build` e relate o resultado real.

## Os outros 19 apps

Os repositórios `facinapp/*` nasceram do mesmo molde e repetem `lib/auth.ts`, `lib/tenancy.ts`, `lib/owner-crypto.ts` e a camada do thelinkpays. Uma correção nesses arquivos quase sempre vale para os outros, então avise no PR quando for o caso em vez de corrigir só aqui em silêncio. O plano da facin é copiar o núcleo de auth e tenancy da barbearia para cá.
