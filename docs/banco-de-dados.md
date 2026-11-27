# Configurar o banco de dados

**SQLite é a opção mais fácil para testar e serve para uma instalação com uma instância e disco persistente.** Escolha PostgreSQL se quiser um banco separado ou se o disco da hospedagem for apagado a cada deploy. Supabase e Neon são serviços PostgreSQL; ambos usam `"type": "postgres"`.

## SQLite

1. No `config.json`, mantenha o bloco `"database": { "type": "sqlite", "path": "data/store.sqlite" }`.
2. No `.env`, deixe `DATABASE_URL=` vazia. Preencha os dados do Discord e a `CREDENTIAL_KEY` conforme a [instalação](../README.md#instalação).
3. Rode `npm run build` e `npm start` na pasta do projeto. O bot cria `data/store.sqlite` e as tabelas. No PowerShell, confira com `Get-Item data/store.sqlite`.
4. Para verificar a persistência, cadastre um produto via `/produtos`, reinicie o bot e abra `/loja`. O produto deve continuar aparecendo. Se hospedar em contêiner ou disco temporário, monte um volume persistente para `data/` ou configure `database.path` para um volume persistente.

Para fazer backup manual, pare o bot antes de copiar a pasta `data/`. Guarde também a `CREDENTIAL_KEY` em local seguro, separada do backup.

## PostgreSQL

1. Crie ou escolha um banco PostgreSQL no [Supabase](#supabase), [Neon](#neon) ou em um servidor próprio. A conta da conexão precisa conseguir criar tabelas e índices no esquema usado pelo bot, além de ler e gravar os dados.
2. No `config.json`, substitua o bloco inteiro por `"database": { "type": "postgres" }`. Retire o campo `path` do SQLite.
3. No `.env`, cole a **URL de conexão PostgreSQL** do serviço, incluindo os parâmetros de TLS fornecidos. Exemplo fictício:

   ```dotenv
   DATABASE_URL="postgresql://usuario:SENHA@host:5432/banco?sslmode=require"
   ```

   Se montar a URL manualmente e a senha contiver `@`, `#`, `:` ou `/`, codifique esses caracteres na URL (`@` vira `%40`, por exemplo). A URL da API do Supabase, a chave `anon` e a `service_role` não são credenciais de conexão PostgreSQL.
4. Rode `npm run build` e `npm start` na pasta do projeto. O bot aplica as migrações e cria as tabelas. No editor SQL do serviço ou no `psql`, confira:

   ```sql
   SELECT version FROM schema_versions ORDER BY version;
   ```

   A consulta deve listar as versões aplicadas. Depois, cadastre um produto no Discord, reinicie o bot e confirme que ele continua aparecendo em `/loja`.

### Supabase

Abra o projeto e clique em **Connect**. Para um bot rodando em rede apenas IPv4, selecione **Session pooler**, normalmente na porta `5432`, e copie a URI completa. Mantenha o usuário e o host como aparecem na URI e substitua `[YOUR-PASSWORD]` pela senha do **banco de dados**. A opção **Direct** serve quando a máquina do bot alcança o endereço exigido pelo serviço, normalmente IPv6. Consulte [Connect to your database](https://supabase.com/docs/guides/database/connecting-to-postgres).

### Neon

Abra o projeto, clique em **Connect** e selecione a branch, o banco e a função de acesso (*role*). Copie a URI PostgreSQL com os parâmetros TLS exibidos pelo Neon. A conexão direta é suficiente para a primeira instalação. Consulte [Connect from any application](https://neon.com/docs/connect/connect-from-any-app).

## Se não funcionar

| Sintoma | O que conferir |
| --- | --- |
| SQLite: o arquivo não aparece. | Rode o bot na pasta do `config.json`. Confira se o tipo é `sqlite` e se o processo pode escrever no caminho escolhido. |
| PostgreSQL: o bot para antes de conectar ao Discord. | Confira URI, senha, porta e TLS. No Supabase, tente **Session pooler** se a conexão direta exigir IPv6 e sua rede só oferecer IPv4. |
| A conexão abre, mas as tabelas não aparecem. | Confira se você está consultando o mesmo banco da URI e se o usuário pode criar tabelas e índices no esquema usado. |
| Os produtos somem depois de reiniciar. | Confira se o SQLite usa o mesmo disco e caminho ou se `DATABASE_URL` aponta para o mesmo banco e branch. |

**Trocar o tipo de banco não copia os dados.** Mudar de SQLite para PostgreSQL aponta o bot para outro armazenamento. Faça backup antes de trocar se já houver produtos, pedidos ou contas conectadas.
