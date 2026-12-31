# Frontends

A module can change how the web page looks and works. There are two ways, chosen by `ui.frontend.version` in the
module's manifest:

| Version | What the module ships | Use it when |
| --- | --- | --- |
| `2` | Only the components and styles it changes. BoardLab provides everything else. | The page should look or behave differently in some places, up to all of them. |
| `1` | A complete page with its own code for everything. | The page shares nothing with BoardLab's own. |

Prefer version 2. A frontend that copies `src/ui` to change a part of it misses every later fix; the official hub does
not accept such modules.

Boardd owns the data and checks every operation, whatever the page looks like. A frontend runs on boardd's origin and
can call the same API as the bundled page, so install and select frontend code only from publishers you trust. A
frontend never receives lease tokens.

## Overriding parts of the page (version 2)

```json
{
  "id": "my-look",
  "category": "frontend",
  "ui": {
    "title": "My look",
    "frontend": { "version": 2, "entry": "frontend.js", "styles": ["frontend.css"] }
  }
}
```

`entry` is a JavaScript module and `styles` an optional list of style sheets, both relative to the module's `ui/`
directory. The entry exports a frontend:

```tsx
import { builtin, defineFrontend, Button, StatusDot, TopBar, useShell, type BoardCardProps } from 'boardlab/ui'

function BoardCard({ board, meta, onOpen }: BoardCardProps) {
  return (
    <article className="my-card" onClick={() => onOpen()}>
      <h3>{board.name}</h3>
      <StatusDot tone={meta.tone} label={meta.stateLabel} />
      <Button onClick={event => { event.stopPropagation(); onOpen('console') }}>打开</Button>
    </article>
  )
}

const DefaultTopBar = builtin(TopBar)

export default defineFrontend({
  components: {
    BoardCard,
    TopBar: props => <><DefaultTopBar {...props} /><MyBanner /></>,
  },
})
```

### What can be overridden

Every component of the page, by its name: the pages (`BoardsPage`, `ScanPage`, `ModulesPage`, `HistoryPage`,
`SettingsPage`), the frame around them (`Shell`, `Sidebar`, `TopBar`), the parts of each page (`BoardCard`,
`HistoryEntryRow`, `ModuleCard`, …), every dialog and sheet, the shared building blocks (`Button`, `Menu`, `Dialog`, …)
and the icons. `src/ui/frontend/components.ts` lists them all, and their types are the contract. An override is used
everywhere the page uses the component, and gets the same props.

- `Button` imported from `boardlab/ui` is the component in use, which may be an override. `builtin(Button)` is
  BoardLab's own, for an override that only wraps it.
- `boardlab/ui` also exports what the pages are built from: `useShell()` (live state, modules, the current user, `run`,
  `toast`, `confirm`, `navigate`), `api`, a hook with the data and operations of each page, sheet and dialog, and the
  functions that derive what is shown (`getBoardRowMeta`, `buildHistoryEntries`, `buildBoardMenu`, …). Use them instead of
  writing them again.
- `Shell` frames the page before boardd's state is known, so it gets everything through its props and must not call
  `useShell()`. Components inside a page can.
- Override the smallest part that does the job. An override of a whole page has to follow every later change of that
  page itself.

### A whole page with another layout

Each page of BoardLab is only layout: a hook gives it the data and the operations, and it places the parts. An override
of a page does the same:

```tsx
import { BoardCard, BoardPromptDialog, BoardSheet, matchesBoardFilter, useBoardsPage } from 'boardlab/ui'

function BoardsPage() {
  const page = useBoardsPage()
  const free = page.boards.map(page.card).filter(card => matchesBoardFilter(card.meta, 'free'))
  return (
    <section className="my-boards">
      <h1>{page.summary}</h1>
      {free.map(card => <BoardCard key={card.board.name} {...card} />)}
      {page.sheet && (
        <BoardSheet {...page.sheet} onTabChange={page.setSheetTab} onClose={page.closeSheet} onPrompt={page.openPrompt} />
      )}
      {page.prompt && <BoardPromptDialog prompt={page.prompt} onClose={page.closePrompt} />}
    </section>
  )
}
```

The hooks are `useBoardsPage`, `useBoardSheet`, `useBoardLogs`, `useScanPage`, `useProposals`, `useModulesPage`,
`useModuleSheet`, `useHistoryPage`, `useBoardlabUpdate`, `useModuleSync`, `useFrontends` and more; `sdk.ts` lists them, and
each documents what it returns. Every page of BoardLab is a working example of its hook.

### Styles

The style sheets load after BoardLab's own. The custom properties in `src/ui/styles/tokens.css` are part of the
contract: set them for `:root` and `[data-theme="dark"]` to change colours, spacing, radii and type everywhere. The class
names inside BoardLab's components are not part of it and may change; give your own components your own class names.

### Building

`react`, `react-dom`, `react-dom/client`, `react/jsx-runtime` and `boardlab/ui` are provided by the page. Leave them out of the bundle, so
that the page and the module share one React:

```sh
esbuild src/frontend.tsx --bundle --format=esm --jsx=automatic --outfile=ui/frontend.js \
  --external:react --external:react-dom --external:react/jsx-runtime --external:boardlab/ui
```

For the types, add BoardLab as a development dependency at a fixed commit (`"boardlab":
"github:troy-mitchell/boardlab#<commit>"`). `tests/fakes/frontend-example/` is a small complete module without a build
step.

### When something is wrong

The page always comes up:

- A module that is disabled, missing or fails to load leaves the built-in page, with a notice that says why.
- An override that throws while rendering is replaced by BoardLab's own component, and the error goes to the browser
  console.
- A name BoardLab does not have is ignored with a warning in the console.

### Compatibility

Within version 2, components and exports are only added, and props only gain optional fields or, for data the page
passes in, further fields. Removing or renaming one, or asking more of an override, needs a new version. Every new
component of the page must be overridable; a test enforces it.

## A complete page of its own (version 1)

```json
{ "ui": { "title": "Example workbench", "frontend": { "version": 1, "entry": "index.html" } } }
```

Put the entry and its assets in the module's `ui/` directory and use relative links. The root redirects to the entry.
The page reads boards, leases and modules through the HTTP API: `GET /api/state` for a snapshot, `GET /api/modules` for
module declarations, `GET /api/events` for changes and `GET /api/console` for console history and output. The wire types
are in `src/shared/types.ts`. It owns everything it shows, including the view model, and does not use `boardlab/ui`.

## Choosing a frontend

- `boards serve --frontend <module-id>` sets the default of that boardd. Installing a module does not select it.
- **设置 → 工作台外观** switches the frontend for this browser: the choice is saved in `localStorage` and opens the
  workbench root without `?frontend`. A saved version 1 frontend redirects itself to its page after the list is read;
  a saved frontend that is no longer offered is forgotten; **恢复默认** removes the saved choice so the default of
  boardd applies again.
- `?frontend=<module-id>` at the workbench root selects one for that visit, ahead of the saved choice; an empty value
  or `simple-ui` opens BoardLab's own page.
- Two frontends with the same name are both offered; the module id shows under the name.
- `GET /api/frontends` lists the frontends that can be opened and the default.

BoardLab's own page is bundled under `dist/builtin/simple-ui` and needs no module, no network and no module process.
