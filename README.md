# Saldo Claro

Aplicação pessoal de controle financeiro com React, Vite e Supabase. Inclui painel mensal, saúde financeira, orçamentos, contas, cartões, parcelamentos, recorrências e caixinhas. Pode ser hospedada gratuitamente na Vercel, Netlify ou Cloudflare Pages, com banco e autenticação no plano gratuito do Supabase.

## Rodar localmente

1. No Supabase, crie um projeto gratuito e abra o **SQL Editor**.
2. Execute o conteúdo de `supabase/schema.sql`.
3. Copie `.env.example` para `.env` e preencha `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` (Settings > API).
4. Execute `npm install` e depois `npm run dev`.

Para adicionar orçamentos a uma instalação já existente, execute também `supabase/migrations/001_budgets.sql` no SQL Editor.

Para ativar contas, cartões, recorrências e caixinhas, execute em ordem `002_daily_control.sql` e `003_savings_boxes.sql`.

Depois, execute `004_security_hardening.sql` para restringir as funções do banco aos papéis corretos.

Execute também `005_optional_savings_expense.sql` para escolher se cada aporte em uma caixinha deve ser contado como saída.

Por fim, execute `006_neutral_savings_history.sql` para exibir no histórico os aportes que não alteram o saldo.

Não coloque a `service_role key` no `.env`: ela é secreta e nunca deve ir para o navegador. O frontend deve usar somente a chave pública `anon`, com as políticas RLS ativas.

## Hospedagem gratuita

Na Vercel ou Netlify, importe esta pasta como um novo projeto e configure as mesmas variáveis de ambiente. Use:

- Build command: `npm run build`
- Publish directory: `dist`

No Supabase, em Authentication > URL Configuration, adicione a URL pública da hospedagem em **Site URL** e em **Redirect URLs**.

## Open Finance automático (Pluggy / Meu Pluggy)

1. No Supabase (**SQL Editor**), execute também `015_pluggy_open_finance.sql`, `016_pluggy_balances_and_improvements.sql` e `017_pluggy_security_hardening.sql`.
2. Para uso pessoal gratuito com o Nubank:
   - Crie sua conta em [meu.pluggy.ai](https://meu.pluggy.ai) e conecte seu Nubank via Open Finance.
   - No dashboard da Pluggy (`dashboard.pluggy.ai`), copie `Client ID` e `Client Secret`.
   - Em **Customization → Connectors**, ative o conector **MeuPluggy**.
3. Adicione as credenciais **sem prefixo `VITE_`** no `.env` local (e nas *Environment Variables* da Vercel, se hospedar lá):
   - `PLUGGY_CLIENT_ID`
   - `PLUGGY_CLIENT_SECRET`
   - *(Recomendado em URL pública)* `PLUGGY_ALLOWED_EMAILS=voce@email.com` (separe múltiplos e-mails por vírgula).
   - *(Opcional para uso de duas pessoas, cada uma com sua conta própria no Meu Pluggy)* `PLUGGY_CREDENTIALS_JSON={"voce@email.com":{"clientId":"...","clientSecret":"..."},"outrapessoa@email.com":{"clientId":"...","clientSecret":"..."}}`.
4. Rode `npm run dev` (ou `npm run dev:mobile` para abrir pelo IP da máquina no celular na mesma rede Wi-Fi). As rotas `/api/connect-token`, `/api/pluggy/connections` e `/api/pluggy/sync` funcionam tanto localmente via middleware do Vite quanto como Serverless Functions na Vercel — sempre validando o JWT do Supabase e mantendo o RLS ativo (sem `service_role key`).
5. No app, clique em **Open Finance** (no hub de contas, no extrato ou no menu do perfil), selecione **Conectar conta**, escolha o conector **MeuPluggy** e conclua o login. As contas e transações serão importadas com deduplicação automática.

## Instalar como aplicativo no celular (PWA)

Ao abrir a URL publicada em HTTPS (ex.: Vercel) no Chrome (Android) ou Safari (iPhone), use **Instalar aplicativo** / **Adicionar à Tela de Início**. O service worker (`public/sw.js`) não armazena em cache respostas de `/api/*`, Supabase ou Pluggy.
