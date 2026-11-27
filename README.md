# GSHARE

Compartilhamento de tela P2P, minimalista e interativo. Sem cadastro: crie uma sala, envie o link, transmita.

## Recursos

- **WebRTC ponto a ponto** — a mídia vai direto entre navegadores (criptografada via DTLS-SRTP). O servidor só faz a sinalização.
- **Áudio do sistema/aba** junto com a tela (quando o navegador permite).
- **Ponteiro laser** com rastro e nome, e **ping** com clique — todos veem onde você aponta.
- **Tinta efêmera** — rabiscos somem sozinhos após ~3s (ou ligue a tinta permanente). Cores por pessoa.
- **Reações** flutuantes (teclas `1`–`8`).
- **Chat** com histórico da sala, links clicáveis e indicador de digitação.
- **Qualidade ajustável** ao vivo: Texto nítido, Movimento (60fps), Máxima (1440p), Economia.
- **Trocar fonte** sem derrubar a transmissão.
- **Gravação local** (WebM) e **captura de imagem** (PNG) — incluindo as anotações.
- **Picture-in-picture**, tela cheia, estatísticas ao vivo (resolução, fps, bitrate, latência).
- **Convite instantâneo** — código curto (ex.: `K7M-2QX`), QR code, link copiado ao criar, WhatsApp e compartilhamento nativo.
- **Prévia da sala** na tela inicial: veja se está ativa e quem transmite antes de entrar. Salas recentes com um clique.
- **Paleta de comandos** `Ctrl/⌘ + K` e atalhos de teclado.
- Qualquer participante pode assumir a transmissão.

## Atalhos

| Tecla | Ação |
|---|---|
| `S` | Compartilhar / parar |
| `P` | Ponteiro laser |
| `D` | Tinta |
| `E` | Limpar tinta de todos |
| `C` | Chat |
| `R` | Gravar |
| `T` | Capturar imagem |
| `F` | Tela cheia |
| `I` | Convidar (código, link, QR) |
| `L` | Copiar link |
| `1`–`8` | Reações |
| `Ctrl/⌘ + K` ou `?` | Paleta de comandos |
| `Esc` | Sair da ferramenta / fechar |

## Rodando

Requer Node.js 18+.

```bash
npm install
npm start
# http://localhost:3000
```

Modo desenvolvimento (reinicia ao salvar): `npm run dev`.

> `getDisplayMedia` exige contexto seguro: funciona em `localhost` ou sob **HTTPS** em produção.

## Configuração

| Variável | Padrão | Descrição |
|---|---|---|
| `PORT` | `3000` | Porta HTTP |
| `MAX_PEERS` | `30` | Máximo de pessoas por sala |
| `ICE_SERVERS` | STUN do Google | JSON com servidores ICE, ex.: `[{"urls":"stun:stun.l.google.com:19302"},{"urls":"turn:turn.exemplo.com:3478","username":"u","credential":"p"}]` |

Em redes corporativas ou NAT simétrico, a conexão P2P pode falhar sem um servidor **TURN** (ex.: [coturn](https://github.com/coturn/coturn) ou um serviço gerenciado). Configure-o em `ICE_SERVERS`.

## Deploy no Cloudflare (Workers + Durable Objects)

O projeto roda nativamente no Cloudflare: `worker.js` serve `public/` (Workers Static Assets) e cada sala é um Durable Object (`Room`) com WebSocket em hibernação. Funciona no plano gratuito (Durable Objects com SQLite).

**Opção A — pelo painel (Git):**
1. Cloudflare Dashboard → **Workers & Pages** → **Create** → **Import a repository**.
2. Escolha `GSHARE`. Build command: vazio (ou `npm install`). Deploy command: `npx wrangler deploy`.
3. Deploy. Cada push na `main` publica de novo.

**Opção B — pela linha de comando:**

```bash
npm install
npx wrangler login
npm run cf:deploy
```

Teste local idêntico à produção: `npm run cf:dev` (http://localhost:8787).

TURN/ICE em produção: `npx wrangler secret put ICE_SERVERS` e cole o JSON.

> Não use **Cloudflare Pages** (só estático): o WebSocket de sinalização precisa do Worker.

## Deploy em host Node

Qualquer host Node com suporte a WebSocket e HTTPS (Render, Railway, Fly.io, VPS).

```bash
docker build -t gshare .
docker run -p 3000:3000 gshare
```

## Arquitetura

```
worker.js          Cloudflare Worker + Durable Object Room (sinalização por sala)
wrangler.toml      configuração do Cloudflare
server.js          alternativa Node: HTTP estático + WebSocket (/ws)
public/
  index.html       SPA (landing + sala)
  styles.css       UI
  js/app.js        estado, sinalização, WebRTC, UI, atalhos
  js/overlay.js    ponteiros, pings e tinta (coordenadas normalizadas ao vídeo)
  js/field.js      fundo interativo da landing
  js/icons.js      ícones SVG
```

Topologia: o apresentador abre uma `RTCPeerConnection` para cada espectador (malha 1→N). Ideal para até ~10–15 espectadores; acima disso, use um SFU.

## Licença

MIT
