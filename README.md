# DnDocs

Anonymous markdown pad: one doc per URL (`/<id>`), plain-text editor, split/view modes, iframe embeds.

    npm ci
    cp config.default.yaml config.yaml    # then edit config.yaml: change the master password
    npm start                             # http://localhost:3000

## Configuration

Your settings go in `config.yaml`, a copy of `config.default.yaml`. Edit only the copy: the server does not read `config.default.yaml`. Git ignores `config.yaml`, so your password stays out of the repository and updates leave your settings alone. Options you leave out have their default, so an older copy keeps working. Restart the server after editing.

The server needs a master password to start. The placeholder `admin` works, with a warning: change it, or set `MASTER_PASSWORD`. With `MASTER_PASSWORD` set, `config.yaml` is optional.

Env: `PORT`, `DATA_DIR` (default `./data`), `CONFIG` (default `./config.yaml`), `MASTER_PASSWORD` (wins over the one in the config file), `TRUST_PROXY`, `FRAME_ANCESTORS` (space-separated origins allowed to embed; unset = anyone).

## Docker

    docker build -t dndocs .
    docker run -d --name dndocs -p 3000:3000 -v dndocs:/data -e MASTER_PASSWORD=… dndocs

Documents are kept in the `dndocs` volume. For your own settings, copy `config.default.yaml` to `config.yaml` as above, edit it and add `-v ./config.yaml:/app/config.yaml:ro`. With a reverse proxy in front, add `-e TRUST_PROXY=uniquelocal`, so that the limits count visitors and not the proxy.

## URLs

- `/` the Create form (name, optional id), and the list of documents below it. A lock icon stands in for whatever needs the master password (see Security); one lock covers both if both do
- `/<id>` a document. It opens in the mode set by `default_mode` in `config.yaml`: `view` (the default), `split` or `edit`. The buttons at the top switch the mode for this visit only. With `view`, a document that was just created opens in split
- `/<id>?embed` no UI except the chapter rail, view-only. `?embed` is the only query parameter
- `/<id>#chapter-slug` opens at that chapter (works in `?embed#...` too)

## Reading

- Chapters: a slim rail of pills sits at the left of the preview (never resizes). Hover it (mouse), tap it (touch) or Tab to it (keyboard) to open the Table of Contents panel beside it. It opens already scrolled to the active chapter, stays open while the pointer is over the rail or panel, and the pin keeps it docked next to the text on wide screens (remembered per browser). Also available in `?embed`.
- Reading position is remembered per doc in the browser; a `#hash` wins over it.
- Theme starts from the OS setting (and follows it) until you press the button, which flips Light / Dark and remembers it.
- Content width: `--content-width` in `public/assets/app.css`.

## Menu and downloads

The gear (top left) opens the settings menu: **Insert image** (in split and edit mode), **Download** (Markdown `.md`, or an `.html` that needs nothing else: styling and uploaded images are inside), **Edit history**, **Document security**, the **theme switch**, and **Delete document**. Ctrl/Cmd+S opens it with Download expanded; there is nothing to save by hand because edits autosave. Printing (or "Save as PDF") gives the document alone, in every mode.

## Edit history

- Gear menu > Edit history lists earlier versions by day, shows what each one changed, and restores any of them. Restoring is itself an edit: the text it replaces stays in the history.
- Autosaves are grouped by session and time. One browser tab editing without a long pause makes one version; a new one starts after 5 minutes without edits, after 30 minutes of editing, when another session edits, or when more than half of the text is removed at once.
- Sessions are anonymous: a tab gets a random name, and others only see a short tag.
- The last 100 versions are kept, as plain files in `data/.history/<id>/`. The history also holds text that was removed since, so it is only shown to those who may edit the document. It moves with the document's id.

## Search

The homepage searches names, ids and text. A document has to contain every word; matches in the name come first. Documents locked for viewing are only found with the master password.

"Download all" saves the documents in the list as a zip of markdown files, with their images. It leaves out passwords and edit histories; for a full backup, copy the `data/` folder.

## Editing together

Open pages, embeds included, pick up changes within a few seconds, without losing the reader's place. When two people type at the same time, changes to different lines are merged. For changes to the same lines the page asks whether to load the latest version or overwrite it.

## Links between documents

`[[id]]` links to another document, `[[id#Heading]]` to a chapter in it, and `[[id|text]]` shows other text. Below a document, "Linked from" lists the documents that link to it: those that the homepage would show you too.

## Images

Paste an image, drop it into the editor, or, in split and edit mode, use the gear menu > Insert image (phones offer the camera and the gallery there). Whoever can edit a document can add images to it.

- PNG, JPEG, GIF, WebP, AVIF and SVG, up to 5 MB each. The limits are in `config.yaml`.
- SVG files are kept as they are, but scripts in them do not run, neither in a document nor when the image is opened by its address.
- The browser makes photos smaller before uploading and removes what the camera stored in them, such as the location. Images sent straight to the API are kept as they are.
- Images have long random names, but no password: whoever has the address of an image can open it, also when its document is locked.
- An image is removed together with the last document that uses it, once that is deleted for good. One that is in no document, edit history or trash goes after 30 days.

## Deleting and renaming

- A deleted document goes to the trash, with its history, for 30 days. `/trash` lists what is there, restores it or deletes it for good. It needs the master password and nothing links to it. If the id was taken in the meantime, the document comes back with a number added.
- When a document's id changes, its old address leads to the new one, embeds included. "Stop that", offered right after the change, ends it; so does creating a new document with the old id.

## Security (`config.yaml`)

Everything is optional; the defaults leave the site fully open, as before.

| option                                       | default | meaning                                                                                                                                                                           |
| -------------------------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `master_password`                            | `admin` | One password that unlocks everything, including every document's own password and the trash. Required; `admin` is a placeholder to change                                         |
| `ask_password_for_creating_docs`             | false   | Creating documents needs the master password                                                                                                                                      |
| `ask_password_for_editing_docs`              | false   | Editing any document needs the master password                                                                                                                                    |
| `ask_password_for_viewing_homepage`          | false   | The list of documents on the homepage needs the master password. Creating documents has its own option                                                                            |
| `ask_password_for_deleting_docs`             | true    | Deleting a document needs the master password or that document's own password. `false`: whoever can edit can delete. Restoring always needs the master password                   |
| `document_specific_security`                 | true    | Documents can have their own password (gear menu > Document security)                                                                                                             |
| `ask_password_for_editing_document_security` | true    | Changing a document's security needs that document's own password or the master password, so only the latter can set a first one. `false`: whoever can edit can set the first one |

- The **list of documents** reveals ids and names. It is open to everyone unless `ask_password_for_viewing_homepage` is on; documents locked for viewing are left out of an open list, except for the master password.
- A document password protects **editing** (anyone can still read) or **viewing and editing**.
- A document's own password replaces `ask_password_for_editing_docs` for that document; the master password always works.
- Passwords are checked on the server (document passwords are stored as scrypt hashes in the document's front matter). A correct password gives the browser a signed token, kept in `localStorage`; changing a password signs everyone out of that document. After 8 wrong passwords an IP waits 10 minutes. Behind nginx, `X-Forwarded-For` is trusted from localhost (`TRUST_PROXY` to change).
- `data/.secret` holds the token signing key. Keep `data/` and `config.yaml` private. Serve over HTTPS: passwords are sent to the server when you unlock.

## Notes

- `data/` also holds `.images`, `.trash` (deleted documents) and `.forwards` (old ids).
- Docs are `data/<id>.md` with a one-line front matter for the name, up to 1 MB each.
- Autosave (800ms, and at once when you leave the page). Without a connection the page keeps trying. Saves send the last-seen revision, so nothing is overwritten unseen; visible pages ask for changes every 4 seconds.
- Editor: CodeMirror 6 in markdown mode (syntax hints, no WYSIWYG). The bundles in `public/assets/` are prebuilt; to change them edit `src/` and run `npm run build`. The licenses of what they contain are in [`licenses.txt`](public/assets/licenses.txt). `npm install --omit=dev` is enough to run the server.
- Rendering: markdown-it (CommonMark + GFM tables, strikethrough, task lists), with single newlines as line breaks (like HackMD). Raw HTML is disabled. Code blocks that name their language are colored by highlight.js.
- No accounts. Wrong passwords and new documents are limited per visitor (`limits` in `config.yaml`); for a busy public server, add a general rate limit in a reverse proxy. Limits need the visitor's real address: if the proxy is not on the same machine, set `TRUST_PROXY` to its address.
- Search engines are asked not to list anything (`X-Robots-Tag: noindex`). That keeps documents out of search results, not out of reach: whoever has the address can still open them.
- Responses are compressed, and a Content-Security-Policy keeps foreign scripts out of the pages.

## Development

`npm run lint` checks the code with ESLint and Prettier, `npm run format` applies Prettier's formatting, and `npm test` runs the tests against a temporary server and data folder. They need Node 20.19 or newer; running the server needs 18. GitHub does the same for every push to `main` and every pull request, and builds and starts the Docker image ([`checks.yml`](.github/workflows/checks.yml)).

## License

[GPL-3.0](LICENSE)
