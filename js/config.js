/* config.js — configuração da licença (pode ser pública: aqui NÃO vai nenhum segredo).
   Preencha depois de publicar o servidor de licenças (veja GUIA_HOTMART.md). */
window.RP_CONFIG = {
  // Endereço do servidor de licenças (Cloudflare Worker), sem barra no final.
  apiBase: '',                 // ex.: 'https://renda-pratica-licencas.SEU-USUARIO.workers.dev'
  // Chave PÚBLICA gerada por `node gerar-chaves.mjs` (cole o JSON inteiro).
  publicKey: null,             // ex.: { "kty":"EC","crv":"P-256","x":"...","y":"..." }

  // Links mostrados ao cliente
  buyUrl: '',                  // página de vendas / checkout da Hotmart
  renewUrl: '',                // link de renovação (pode ser o mesmo checkout)
  supportUrl: '',              // ex.: 'https://wa.me/5524999999999' ou 'mailto:contato@seudominio.com.br'
  supportLabel: 'Falar com o suporte',

  checkEveryHours: 24,         // com internet, o app confirma a licença a cada X horas
  warnDays: 30,                // avisa quando faltar X dias para vencer
};
