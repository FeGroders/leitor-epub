# Libelia — leitor de EPUB

Leitor de livros EPUB (2 e 3) que roda inteiro no navegador, sem dependências externas e sem servidor.
O mesmo código gera duas versões:

- **Extensão** para Chrome e Edge
- **Site instalável (PWA)** em [libelia.app](https://libelia.app): funciona offline e pode ser instalado no computador, no Android e no iPhone

## Montar

Requer só Python 3:

```
python build.py          # gera dist/extension/ e dist/web/
python build.py --zip    # também gera dist/libelia-<versão>.zip para as lojas de extensões
```

### Testar a extensão

1. Rode `python build.py`
2. Abra `chrome://extensions` e ative **Modo do desenvolvedor**
3. Clique em **Carregar sem compactação** e selecione a pasta `dist/extension`
4. Clique no ícone da extensão: o leitor abre em uma nova aba

### Testar o site

Sirva a pasta `dist/web` por HTTP (o service worker não funciona abrindo o arquivo direto), por exemplo:

```
python -m http.server 8000 --directory dist/web
```

No Windows, o servidor do Python pode enviar `.js` como texto e o navegador recusar; nesse caso use outro servidor (como `npx serve dist/web`).

### Publicação do site

O workflow `.github/workflows/site.yml` monta e publica `dist/web` no GitHub Pages a cada push na `main`.
Para ativar: **Settings → Pages → Source: GitHub Actions**. Para usar o domínio `libelia.app`, configure-o em **Settings → Pages → Custom domain** e aponte o DNS do domínio para o GitHub Pages.

## Recursos

- **Modos de leitura:** uma página, duas páginas (lado a lado) e rolagem contínua
- **Temas:** Claro, Sépia, Cinza, Escuro e Preto
- **Ajustes:** tamanho do texto, fonte (do livro, serifada, sem serifa), espaçamento entre linhas, margens e texto justificado
- **Biblioteca:** os livros abertos ficam salvos, com capa e progresso; ao reabrir, continua de onde parou
- **Marcadores:** marque a página atual e veja todos na aba "Marcadores" do painel lateral, com trecho e data; a posição é guardada pelo texto, então continua certa mesmo mudando fonte, margem ou modo
- **Busca no texto:** procura em todo o livro, sem diferenciar maiúsculas nem acentos ("coracao" encontra "Coração"), com os resultados destacados na página
- **Notas de rodapé em janela flutuante:** clicar no número de uma nota mostra o texto dela numa janela sobre a página, sem perder o lugar. Funciona com notas EPUB 3 (`epub:type="noteref"`/`footnote`) e com notas no estilo antigo (número sobrescrito apontando para um arquivo de notas). "Ir para a nota" abre o local completo; Esc ou clique fora fecha
- **Sumário** navegável e links internos do livro
- Barra de progresso clicável para saltar para qualquer ponto
- **Destaques e anotações:** selecione um trecho para destacar em 4 cores e escrever uma nota. A nota aparece num balão ao passar o mouse sobre o trecho e no topo da barra ao clicar nele. Os destaques ficam na aba "Destaques" do painel lateral e podem ser exportados em Markdown ou copiados
- **Cartão para redes sociais:** transforma um trecho numa imagem no estilo das letras do Spotify (cor tirada da capa, texto grande, capa e título no topo), nos formatos Post (1080×1350), Story (1080×1920) e Quadrado. Fundos: cores (incluindo a da capa), 10 degradês prontos, cor ou degradê personalizado (2 cores e ângulo), estampas geradas pelo leitor (mármore claro e escuro, grade, montanhas, aurora e papel) ou uma imagem sua. Dá para baixar, copiar ou compartilhar
- **Dicionário e tradução:** "Definir" abre o Wikcionário e "Traduzir" abre o Google Tradutor com o trecho selecionado, numa nova aba
- **Leitura em voz alta:** usa as vozes do navegador, lê frase por frase com destaque e vira a página sozinha; dá para escolher voz e velocidade ou começar de um trecho selecionado
- **Tempo restante:** estimativa do tempo para terminar o capítulo e o livro, que aprende com a sua velocidade de leitura
- **Fontes extras:** Literata, Lora, Atkinson Hyperlegible e OpenDyslexic (para dislexia), embutidas na extensão
- **Celular:** interface compacta, virar a página deslizando, seleção por toque longo, instalação na tela inicial e uso offline. No Android, livros podem ser abertos pelo "Compartilhar"; no computador, com o app instalado, pelo "Abrir com"
- **Idiomas:** português, inglês e espanhol, escolhidos pelo seletor com o globo na barra superior. Na primeira vez, o leitor usa o idioma do navegador

## Atalhos

| Tecla | Ação |
|---|---|
| → / ← , Espaço, PageDown / PageUp | Próxima / página anterior |
| 1 / 2 / 3 | Uma página / Duas páginas / Rolagem |
| M | Marcar / desmarcar a página |
| L | Ouvir o livro (iniciar / pausar a leitura em voz alta) |
| Ctrl+F ou / | Buscar no livro (Enter: próximo resultado, Shift+Enter: anterior) |
| T | Sumário e marcadores |
| A | Aparência |
| B | Biblioteca |
| + / − | Tamanho do texto |
| F | Tela cheia |

Também dá para virar a página clicando nas laterais do texto, com a roda do mouse ou, no celular, deslizando o dedo.
O modo duas páginas só é usado quando a janela tem pelo menos 900 px de largura; em janelas mais estreitas ele mostra uma página.

## Estrutura

```
app/                  O leitor (compartilhado pela extensão e pelo site)
  reader.html/.css    Interface
  js/zip.js           Leitor de ZIP (usa DecompressionStream nativo)
  js/epub.js          Parser de EPUB: metadados, spine, sumário, capa, capítulos
  js/storage.js       Biblioteca (IndexedDB) e preferências (chrome.storage ou localStorage)
  js/reader.js        Paginação, temas, navegação e interface
  js/i18n.js          Traduções da interface (pt, en, es)
  js/highlights.js    Destaques, notas, dicionário/tradução e exportação
  js/sharecard.js     Cartão de citação para redes sociais (canvas)
  js/backgrounds.js   Estampas do cartão, geradas por código
  js/tts.js           Leitura em voz alta (Web Speech API)
  fonts/              Fontes embutidas (SIL Open Font License; licenças na pasta)
  icons/              Ícones e logo (logo.svg)
extension/            Só da extensão: manifest.json, background.js, _locales/
web/                  Só do site: manifesto do app, service worker (sw.js), js/pwa.js, ícones do app
build.py              Monta dist/extension e dist/web
```

A paginação usa colunas CSS dentro de um iframe: cada "página" é uma coluna (ou duas, no modo duplo) e a navegação desloca o conteúdo horizontalmente.

## Licença

Código: [MIT](LICENSE). Fontes em `fonts/`: SIL Open Font License 1.1 (veja os arquivos `LICENSE-*.txt`).
