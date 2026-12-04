# UIport ↗

**Da seção no navegador para HTML, CSS e assets reais no seu projeto.**

[![npm version](https://img.shields.io/npm/v/uiport?style=flat-square&color=171717)](https://www.npmjs.com/package/uiport)
[![Agent Skills compatible](https://img.shields.io/badge/Agent_Skills-compatible-171717?style=flat-square)](https://agentskills.io)
[![Node.js 22.14+](https://img.shields.io/badge/node-%3E%3D22.14-171717?style=flat-square)](#instalação-e-uso)
[![MIT license](https://img.shields.io/badge/license-MIT-171717?style=flat-square)](LICENSE)

Pedir para um agente de código recriar uma seção a partir de um link ou screenshot faz ele chutar espaçamento, fontes, CSS e assets no escuro. O UIport extrai o DOM renderizado, o CSS original e os assets locais em segundos e comprova o que bate entre viewports com diff de pixels e pranchas lado a lado.

[English](README.md) · [Matriz de suporte](docs/support.md) · [Revisão de engenharia](docs/analysis.md) · [Contribuição](CONTRIBUTING.md)

![Seção responsiva autoral criada para o UIport](docs/demo.png)

- **Descoberta assistida (`probe`)**: lista containers candidatos visíveis, seletores únicos, fontes carregadas, bibliotecas visuais, canvases e animações antes de capturar.
- **Exportação local autossuficiente**: gera `index.html` + `assets/` com imagens, fontes e recursos CSS localizados para preview offline.
- **Prova visual em múltiplos viewports**: `validate --evidence-dir` e `diff --evidence-dir` geram PNGs de diff e pranchas `Source | Output | Diff` fora da pasta entregue.
- **Páginas reais**: capture atrás de login com `--storage-state` (nunca copiado para a saída) e feche banners de cookie ou abra abas com `--pre-js` / `--pre-js-file`.
- **Local, determinístico e MIT**: roda em Node.js 22.14+ (macOS, Linux, Windows), sem conta, chave de API, telemetria ou serviço hospedado.

## Instalação e uso

Requer **Node.js 22.14+** (recomendamos Node 24 LTS). O Chromium é instalado explicitamente, ou a ferramenta usa Chrome/Edge já disponíveis. Sessões pessoais do navegador nunca são importadas.

Execute em qualquer pasta, inclusive vazia (`npx` baixa o UIport sem exigir `package.json`):

```sh
npx uiport browser install
npx uiport probe --url "https://seu-site.example"
npx uiport capture --url "https://seu-site.example" --selector "#hero" --out ./minha-secao
npx uiport serve --dir ./minha-secao
npx uiport validate --url "https://seu-site.example" --selector "#hero" --dir ./minha-secao --evidence-dir ./minha-secao-evidence
```

Para uso frequente: `npm install -g uiport`, depois `uiport --help`. Fixe uma versão com `npx uiport@<versao>` quando precisar reproduzir capturas (`0.1.5` é a versão publicada atual no npm; `probe`, `--evidence-dir`, `--pixel-threshold`, `--pre-js`, `--pre-js-file` e `--reduced-motion` fazem parte da próxima versão `0.2.0` e já podem ser testados pelo repositório abaixo).

## Usar com agentes de código

Instale a [skill do UIport](skills/uiport/SKILL.md) globalmente:

```sh
npx skills add LorranHippolyte/uiport -g
```

Ou leia [uiport.md](uiport.md) diretamente. Depois peça ao seu agente em linguagem natural:

```text
Extraia a seção hero de https://seu-site.example para ./minha-secao e valide nos viewports
Porte a seção de preços de https://seu-site.example para components/Pricing.tsx usando o UIport como base
Capture #dashboard de https://app.example usando ./state.json e feche o banner de cookies antes
```

O agente usa `probe` para descobrir o seletor, `capture` para extrair DOM/CSS/assets reais, `inspect` para ler limitações e `validate --evidence-dir` para inspecionar as pranchas `*-compare.png` antes de concluir. O UIport não chama nenhuma API de LLM.

## O que você recebe

```text
minha-secao/
├── index.html     # HTML renderizado, CSS original conservador e replay de WAAPI suportado
└── assets/        # Imagens, fontes, SVGs e recursos referenciados localizados
```

## Escopo e limites

O UIport exporta o DOM do primeiro viewport, preserva o CSS original de forma conservadora (incluindo regras fora da seção) e compara vários tamanhos de tela. Escolha um seletor que resolva para exatamente um container visível (`main`, `section`, `div`), `body` para a página visível ou `html` para incluir também scripts originais do `<head>`. Uma raiz que não exibe nada é relatada como resultado parcial.

Ele **não** percorre múltiplas URLs, não converte a saída automaticamente em componentes React/Vue/Tailwind e não reconstrói estado arbitrário de aplicação externa. Scripts dentro do conteúdo selecionado, eventos inline e bibliotecas visuais reconhecidas são preservados por padrão (`SOURCE_RUNTIME_UNVERIFIED`); passe `capture --omit-scripts` para omiti-los (`SOURCE_RUNTIME_OMITTED`). Animações CSS e Web Animations serializáveis em `DocumentTimeline` podem acompanhar a seção; inicialização externa, canvases (apenas frame estático), iframes (desabilitados) e troca estrutural de DOM entre breakpoints continuam exigindo revisão manual. Consulte a [matriz de suporte](docs/support.md) antes de interpretar um resultado aprovado.

### Experimentar os exemplos autorais pelo repositório

```sh
git clone https://github.com/LorranHippolyte/uiport.git
cd uiport
npm ci
node bin/cli.mjs browser install
node bin/cli.mjs serve --dir examples/responsive-hero --port 4173
```

Em outro terminal, na mesma pasta:

```sh
node bin/cli.mjs probe --url http://127.0.0.1:4173
node bin/cli.mjs capture --url http://127.0.0.1:4173 --selector '#hero' --out ./extractions/hero
node bin/cli.mjs validate --url http://127.0.0.1:4173 --selector '#hero' --dir ./extractions/hero --evidence-dir ./extractions/hero-evidence
node bin/cli.mjs serve --dir ./extractions/hero --port 4174
```

Abra `http://127.0.0.1:4174`. O segundo exemplo, `examples/css-motion`, usa o seletor `#motion` e contém hover, foco e animações CSS. Ambos os exemplos e suas ilustrações são autorais do UIport.

## Comandos e opções

| Comando | Resultado |
|---|---|
| `probe --url URL [--selector CSS]` | Descobre seletores candidatos, fontes, bibliotecas, canvases e animações sem gravar arquivos |
| `capture --url URL --selector CSS --out PASTA` | Captura uma seção renderizada |
| `serve --dir PASTA --port 4173` | Abre servidor local; encerra com Ctrl+C |
| `validate --url URL --selector CSS --dir PASTA` | Compara screenshots, verifica erros de rede/JS e opcionalmente gera pranchas com `--evidence-dir` |
| `inspect --dir PASTA` | Lê as limitações de uma seção exportada, sem abrir navegador |
| `diff --before PASTA --after PASTA` | Compara duas seções exportadas: pixels, limitações e pranchas opcionais com `--evidence-dir` |
| `examples` | Serve os exemplos originais que acompanham o pacote |
| `browser install` | Instala Chromium compatível com a versão de Playwright do pacote |
| `--help` / `--version` | Mostra ajuda ou versão sem abrir navegador |

`probe`, `capture`, `validate` e `diff` aceitam `--viewports` (`probe` usa o primeiro viewport), `--wait`, `--timeout`, `--locale`, `--color-scheme`, `--reduced-motion` e `--json`. `probe`, `capture` e `validate` também aceitam `--max-scroll-steps`, `--storage-state`, `--pre-js` e `--pre-js-file`. `validate` e `diff` aceitam `--evidence-dir` e `--pixel-threshold`. `capture --dry-run` confere o seletor na página sem escrever nada.

- **Seções atrás de login (`--storage-state FILE`):** passe o arquivo de estado de sessão gerado pelo Playwright/navegador. O UIport o lê apenas na página de origem e nunca o copia nem grava seu caminho na saída.
- **Preparação da origem (`--pre-js CODE` / `--pre-js-file FILE`):** executa JS somente na página de origem antes da rolagem e captura para fechar banners de cookies ou abrir abas (até 256 KiB; nunca copiado para a saída; falhas emitem `PRE_JS_FAILED`).
- **Padrões:** quatro viewports (`1440x900,1024x768,768x1024,375x812`), espera de 1200 ms, prazo total de 120 s, 80 passos de rolagem, idioma `pt-BR`, `--color-scheme light`, `--reduced-motion no-preference` e `--pixel-threshold 0.1`. Mantenha as flags consistentes entre captura e validação.
- **Orçamento de recursos:** 20 MiB por arquivo e 100 MiB no total (`--max-resource-mb`, `--max-total-mb`), reaproveitando respostas do navegador e usando fetch HTTP como fallback (prazo de 15 s). Os limites controlam bytes retidos e baixados pela exportação, não a memória total do Playwright.
- **Seleção de navegador:** defina `UIPORT_BROWSER_PATH` para escolher um executável explicitamente; sem override, o UIport tenta Chromium compatível, Chrome e Edge instalados.

## Como interpretar o resultado

- **Capture retorna 0:** criou o artefato sem limitações conhecidas relatadas (não certifica equivalência funcional completa).
- **Capture retorna 2:** criou um artefato parcial. Leia `limitations` antes de usar.
- **Retorno 1:** falha operacional (`code` + `hint`), ou falha nas verificações pedidas no `validate`.
- **Validate retorna 0:** verificações visuais/de rede passaram nos estados observados; `behavior` continua `not-tested`.
- **Diff retorna 0 / 2:** `0` quando ambas as exportações coincidem em pixels e limitações; `2` quando diferem.

Sem `--json` o stdout traz um resumo legível; com `--json` traz um único documento JSON e o progresso vai para stderr. O `inspect` retorna `2` quando há limitação e `1` quando o artefato falta ou está danificado. `serve --json` emite um documento de prontidão e permanece ativo até ser encerrado. Pastas `--out` ou `--evidence-dir` não vazias nunca são sobrescritas, e `--evidence-dir` não pode sobrepor `--dir`, `--before` ou `--after`.

A comparação visual desativa animações, aceita por padrão 2% de diferença de pixels e até 5 px de diferença de altura; isso não comprova cliques, hover, efeitos de scroll ou estado de framework. Requisições externas são bloqueadas por padrão na saída (inclusive outra porta de localhost); `--allow-external` desativa essa checagem offline. Extrações do protótipo continuam compatíveis com `validate`.

Compatibilidade com o protótipo e mudanças intencionais de comandos/limites: [notas de migração](docs/migration.md).

O que a revisão de engenharia encontrou, o que mudou, o que foi medido e o que foi deixado de fora de propósito: [revisão de engenharia](docs/analysis.md).

## Contribuir

Relatos de bugs, casos de teste reduzidos, documentação e melhorias no tratamento de recursos são bem-vindos. Veja [CONTRIBUTING.md](CONTRIBUTING.md) e [arquitetura](docs/architecture.md). Use fixtures locais autorais; não envie extrações de clientes. Depois de instalar o browser, `npm run check` executa todas as verificações de desenvolvimento.

## Autoria e licença

Criado e mantido por **[Lorran Hippolyte](https://github.com/LorranHippolyte)**, com desenvolvimento e manutenção da **LuminaSoft**. Compartilhado com a comunidade **AI Coders Academy**.

Código e exemplos autorais sob [licença MIT](LICENSE). Use páginas próprias ou cujo uso esteja autorizado. A licença da ferramenta não concede direitos sobre material de terceiros capturado; veja [NOTICE](NOTICE). [Segurança](SECURITY.md) · [Governança](GOVERNANCE.md) · [Conduta](CODE_OF_CONDUCT.md).
