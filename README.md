# phone-tmux-compact

A minimal dark theme for the [pi coding agent](https://github.com/earendil-works/pi), tuned for using pi on a phone inside tmux.

This repo can be used two ways:

1. **Theme only** — just install the JSON color theme.
2. **Full phone mode package** — install the theme plus a compact Pi extension that auto-enables on narrow tmux panes.

The phone-mode extension intentionally leaves tmux's own status bar alone by default, so a normal tmux setup keeps its bottom bar instead of having it dimmed or hidden.

## Design goals

- **Mobile-first:** low visual noise for small screens and narrow tmux panes.
- **Compact:** message backgrounds and borders are muted so content gets the focus.
- **Dark terminal friendly:** very dark surfaces with soft cyan accents.
- **Readable tool output:** subdued output colors with clear success/error/warning states.
- **Tmux-friendly:** Pi gets compact; tmux remains controlled by your tmux config.

## Install: full phone mode package

```bash
pi install https://github.com/CodyBontecou/pi-phone-tmux-compact-theme
```

This installs:

- [`themes/phone-tmux-compact.json`](themes/phone-tmux-compact.json)
- [`extensions/phone-mode.ts`](extensions/phone-mode.ts)

When pi starts inside tmux with a terminal width of 100 columns or less, phone mode auto-enables and applies the `phone-tmux-compact` theme.

### Tmux status behavior

By default, phone mode keeps tmux unchanged — equivalent to:

```bash
PI_PHONE_MODE_TMUX=none pi
```

If you want the old ultra-minimal behavior where the tmux bar is visually dimmed, run:

```bash
PI_PHONE_MODE_TMUX=stealth pi
```

Or inside pi:

```text
/phone-mode tmux-stealth
```

### Hiding the tmux green bar

The green bar is tmux's `status` line, not part of the Pi theme. You can hide it a few ways.

Inside pi, with this package's phone-mode extension installed:

```text
/phone-mode tmux-off
```

Restore it from pi:

```text
/phone-mode tmux-on
```

For the current tmux session, without using pi:

```bash
tmux set-option status off
```

Restore it:

```bash
tmux set-option status on
```

Launch pi with phone mode hiding tmux automatically:

```bash
PI_PHONE_MODE_TMUX=off pi
```

Make it permanent for all tmux sessions by adding this to `~/.tmux.conf`:

```tmux
set -g status off
```

Then reload tmux config:

```bash
tmux source-file ~/.tmux.conf
```

If you use a mobile terminal workflow that depends on the tmux status line for gestures or session UI, try `PI_PHONE_MODE_TMUX=stealth pi` instead of fully hiding it.

## Install: theme only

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

Pi themes are only color JSON; they cannot run tmux commands. Tmux behavior is handled by the optional `phone-mode` extension included in this package.

Pi discovers custom themes from `~/.pi/agent/themes/*.json`, project-local `.pi/themes/*.json`, and installed pi packages. The theme name inside the JSON is `phone-tmux-compact`.

## License

MIT
