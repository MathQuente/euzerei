<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/logo/euzerei-horizontal-on-dark.svg">
  <img src="docs/logo/euzerei-horizontal.svg" alt="EuZerei" height="56">
</picture>

# EuZerei (API)

[![CI](https://github.com/MathQuente/euzerei/actions/workflows/ci.yml/badge.svg)](https://github.com/MathQuente/euzerei/actions/workflows/ci.yml)

API do EuZerei, um rastreador de biblioteca de jogos: guarda cada jogo no status certo, com horas por plataforma, nota e review, e importa a biblioteca da Steam, da PSN e do Xbox.

**Demo:** https://euzereiapp.vercel.app

Este repositório é a API. O front-end fica em [MathQuente/euzerei-front-end](https://github.com/MathQuente/euzerei-front-end).

## Funcionalidades

- Catálogo de jogos vindo do IGDB
- Biblioteca pessoal com status, horas por plataforma, notas e reviews
- Importação das bibliotecas Steam, PlayStation e Xbox por jobs em segundo plano
- Seguir outros usuários e ver bibliotecas públicas
- Login com e-mail e senha, Google e Discord, com sessão em cookie httpOnly
- Confirmação de e-mail e recuperação de senha

## Stack

- **API:** Fastify 5, TypeScript, Zod (validação e tipos das rotas)
- **Banco:** PostgreSQL com Prisma 7
- **Cache e filas:** Redis, ioredis e BullMQ
- **Autenticação:** `@fastify/jwt`, `@fastify/cookie` e `@fastify/oauth2`
- **Dados de jogos:** IGDB
- **Qualidade:** Vitest nos testes, ESLint no lint, GitHub Actions no CI
- **Hospedagem:** Render (API), Vercel (front-end)

## Estrutura do repositório

- `src/routes/` — rotas e schemas HTTP
- `src/controllers/` — camada fina entre a rota e o service
- `src/services/` — regras de negócio e cache-aside
- `src/repositories/` — único ponto de acesso ao Prisma e ao Redis
- `src/queues/` e `src/workers/` — jobs de importação (Steam, PSN, Xbox)
- `src/scripts/` — sincronização com o IGDB e backfills
- `prisma/` — schema, migrations e seeds
- `docs/` — mapa do código e logo

## Arquitetura

```mermaid
flowchart LR
  F[Front-end React] -->|/api| A[API Fastify]
  A --> P[(PostgreSQL)]
  A --> R[(Redis)]
  A --> Q[BullMQ]
  Q --> S[Steam / PSN / Xbox]
  A --> I[IGDB]
```

O código é dividido em camadas: `routes` → `controllers` → `services` → `repositories`. Os controllers são finos, as regras de negócio ficam nos services, e os repositories são o único ponto de acesso ao Prisma e ao Redis.

### Cache do catálogo

Os dados do IGDB passam por três níveis:

1. Redis, em cache-aside, para respostas repetidas.
2. Um espelho no PostgreSQL (`games_cache`), sincronizado manualmente, para não depender da API externa em toda consulta.
3. A API do IGDB, como fonte original.

## Documentação

- Mapa detalhado do código, com rotas, schema, fluxo de autenticação e importações: [`docs/CODEBASE_MAP.md`](docs/CODEBASE_MAP.md)

## API

[`docs/openapi.json`](docs/openapi.json) descreve todas as rotas: o que cada uma aceita, o que responde e que sessão exige. No Postman, use **Import** e escolha o arquivo.

Para navegar e testar no navegador, coloque `API_DOCS=true` no `.env` e abra http://localhost:3333/docs (desligado quando `NODE_ENV=production`).

- Rotas de usuário usam o cookie `accessToken`: chame `POST /auth/login` antes. O navegador reenvia o cookie sozinho; ele é `Secure`, então em outro cliente confira se é enviado em `http://localhost`.
- Rotas `/admin` usam `Authorization: Bearer <token>`, obtido em `POST /panel/auth/login`.

Depois de mudar uma rota ou um schema, rode `npm run openapi`; um teste falha se o arquivo estiver desatualizado.

## Como rodar

Pré-requisitos: Node 22 ou mais novo e Docker.

```bash
npm install
cp .env.example .env     # preencha os valores
docker compose up -d     # PostgreSQL (porta 5433) e Redis (porta 6381)
npx prisma migrate dev
npm run dev              # API em http://localhost:3333
```

As variáveis básicas para subir a API são `DATABASE_URL`, `REDIS_URL`, `SECRET_JWT_KEY` e `FRONTEND_URL`. `ORIGIN_SECRET` (mínimo de 32 caracteres) é recomendada em produção. As chaves do IGDB, Steam, Xbox, PSN, Google, Discord e Cloudinary só são necessárias para as funcionalidades que dependem delas.

`npm run seed:demo` popula o banco com dados de exemplo.

## Scripts

| Comando | O que faz |
| --- | --- |
| `npm run dev` | API em modo watch |
| `npm run build` | compila para `dist/` |
| `npm start` | roda a versão compilada |
| `npm run openapi` | regenera `docs/openapi.json` |
| `npm test` | testes com Vitest |
| `npm run lint` | lint com ESLint |
| `npm run typecheck` | checagem de tipos com `tsc --noEmit` |
| `npm run check` | lint, tipos, formatação e testes |

## CI

O GitHub Actions (`.github/workflows/ci.yml`) roda em todo push e pull request: `npm ci`, `npx prisma generate`, `npm run lint` e `npm test`, com Node 22. Os testes não precisam de PostgreSQL, Redis nem de chaves externas.

## Deploy

A API roda na Render e o front-end na Vercel. O repositório também traz um `Dockerfile` e um `docker-compose.prod.yml` com Caddy, para hospedar por conta própria.

## Licença

[MIT](LICENSE)
