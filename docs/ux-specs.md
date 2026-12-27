# UX wireframes

The wireframes are in `docs/ux/`, written in [Cyanotype](https://github.com/eerieA/cyanotype), a text language for UI wireframes and flows.

| File | Shows | Changes when |
|---|---|---|
| `docs/ux/current.ui` | Lichra as it is now | The app's layout or flows change, in the same commit |
| `docs/ux/planned.ui` | A prototype of Lichra from v5 onwards | The plan changes, including when building a version shows that something should work differently |

`planned.ui` is a draft, not a specification. `docs/roadmap.md` describes the planned features and the reasons for them, so where the two disagree, follow the roadmap and correct the wireframe.

When a planned version is built, update `current.ui` to match the app, not the prototype. `planned.ui` then moves on to the next version.

The wireframes show what is on each screen and what leads where. They leave out colours, exact sizes and other visual styling.

## Viewing a wireframe

After `npm install`, compile it from the repo root and open the result in a browser:

```bash
npx cyanotype docs/ux/current.ui tmp/current.html
```
