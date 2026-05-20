# phone-tmux-compact

A minimal dark theme for the [pi coding agent](https://github.com/earendil-works/pi), tuned for using pi on a phone inside tmux.

The theme keeps borders and tool chrome intentionally quiet, leans on terminal default text where possible, and uses a small high-contrast accent palette so narrow mobile panes stay readable.

## Design goals

- **Mobile-first:** low visual noise for small screens and narrow tmux panes.
- **Compact:** message backgrounds and borders are muted so content gets the focus.
- **Dark terminal friendly:** very dark surfaces with soft cyan accents.
- **Readable tool output:** subdued output colors with clear success/error/warning states.

## Install

```bash
mkdir -p ~/.pi/agent/themes
curl -L \
  https://raw.githubusercontent.com/CodyBontecou/pi-phone-tmux-compact-theme/main/themes/phone-tmux-compact.json \
  -o ~/.pi/agent/themes/phone-tmux-compact.json
```

Then select `phone-tmux-compact` from pi's `/settings` screen.

Alternatively, add it manually to `~/.pi/agent/settings.json`:

```json
{
  "theme": "phone-tmux-compact",
  "themes": [
    "/Users/YOU/.pi/agent/themes"
  ]
}
```

Replace `/Users/YOU` with your home directory path.

## Files

- [`themes/phone-tmux-compact.json`](themes/phone-tmux-compact.json) — the pi theme file.

## Palette

| Token | Color |
| --- | --- |
| Foreground | `#d5dde8` |
| Muted | `#687383` |
| Dim | `#3d4552` |
| Accent | `#5eead4` |
| Accent 2 | `#8bd5ff` |
| Success | `#82d88f` |
| Error | `#ff6b7a` |
| Warning | `#f6c177` |
| Base surface | `#0d1017` |

## Notes

Pi discovers custom themes from `~/.pi/agent/themes/*.json` and project-local `.pi/themes/*.json` directories. The theme name inside the JSON is `phone-tmux-compact`.

## License

MIT
