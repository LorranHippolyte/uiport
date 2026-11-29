# Launch kit — prepared, not posted

The 0.1.5 release is published on npm and GitHub (2026-11-29). The announcement below has not been sent: sending community messages requires explicit maintainer authorization. Update the version and date here when a new release ships, and keep the script synchronized with the current README.

## Community post (Português)

**Imagem:** `docs/launch-0.1.5.png` (2400×1350, 2x) ou `docs/launch-0.1.5-1x.png` (1200×675). Anexar pela interface: o MCP não sobe imagem. O HTML que gera a peça está em `tools/launch-card.html`.

**Convenção da comunidade:** título em negrito na primeira linha do corpo, sem campo `title`.

---

**UIport: traga uma seção de qualquer página para o seu projeto, como HTML e CSS editáveis**

Pessoal, criei o **UIport**, uma ferramenta open source para levar uma seção de uma página web ao seu projeto como HTML, CSS e assets editáveis.

A ideia nasceu de uma necessidade prática: começar a partir de uma implementação real, inspecionar os detalhes e continuar o desenvolvimento com nosso agente de código.

O fluxo é: capturar → abrir localmente → comparar → adaptar.

**Se a seção está atrás de um login, dá para capturar também.** Você passa um arquivo de estado de sessão — que o próprio browser produz e que você controla — e a ferramenta o usa só na página de origem. Ela nunca vê a sua senha, e o HTML exportado abre sem nenhuma sessão, como abriria para quem o recebe.

**A ferramenta diz o que não conseguiu fazer.** Toda falha sai com um código e uma dica — seletor que não resolveu, pasta de saída ocupada, página que não respondeu — e toda limitação da captura vem com o que fazer a respeito. Tem `inspect` para ler as limitações de um artefato já exportado sem abrir browser, e `diff` para comparar duas seções depois de uma edição manual.

Animações CSS e alguns casos de Web Animations são suportados. Ela não promete recuperar qualquer runtime, nem gerar uma aplicação React automaticamente, nem garantir comportamento: a comparação é visual, e a diferença entre as duas coisas é dita na cara.

```sh
npx uiport@0.1.5 --help
```

No repositório há dois exemplos autorais, documentação em português e inglês e uma skill para agentes. Código MIT, sem conta ou chave de IA.

GitHub: https://github.com/LorranHippolyte/uiport
npm: https://www.npmjs.com/package/uiport

Criado e mantido por mim, Lorran Hippolyte, com desenvolvimento e manutenção da LuminaSoft. Compartilhado com a comunidade AI Coders Academy.

Se testar, conte qual caso ajudou você e onde encontrou limitações. Fixtures pequenas, melhorias na documentação e PRs são muito bem-vindos.

---

Espaços onde o Lorran **não** pode postar: `review-de-ferramentas` (Radar AI) e `avisos`.

## Demonstration script (60–90 seconds)

1. Show `examples/responsive-hero` running locally and explain that it is original, redistributable material.
2. In a second terminal, run the README capture command with selector `#hero` and a new output directory.
3. Open the exported section on another port. Show its two-item directory and editable HTML/CSS.
4. Resize desktop to mobile and hover the call-to-action. `demo.webm` records this from an actual capture; `demo.png` is the still image used in the README.
5. Run validation and show the distinction between visual/network success and `behavior: not-tested`.
6. Run `uiport inspect --dir` on the same artifact: the limitations come back without opening a browser.
7. If there is time, run `uiport diff` between the original export and a copy with one color changed, and show that the difference is reported instead of guessed.

Close with the GitHub link, supported cases, contribution invitation and credits.

The login case is demonstrated only if the audience has a page of their own to show; the command is `capture --storage-state FILE`, and the point to make is that the session is used on the source page only and never reaches the export.

Regenerate the capture-based visual assets with `npm run demo`. This does not publish them.

## Learning after launch

Review aggregate npm downloads, GitHub traffic where available, useful issues, external PRs and reported use cases. Downloads are not unique users and stars do not establish usefulness. No telemetry is added to the CLI.
