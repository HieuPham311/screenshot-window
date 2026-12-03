# screenshot-app

An Electron application with React and TypeScript

## Screenshot and OCR shortcuts

- `Command/Ctrl + Shift + Z` opens a region selector, copies the selected image to the clipboard, and shows a `Save Image` action.
- `Command/Ctrl + Shift + G` opens a region selector, captures the selected area, and recognizes Vietnamese/Latin text locally. The result window shows the image and recognized text side by side. If no text is found, the text area remains empty.

## Recommended IDE Setup

- [VSCode](https://code.visualstudio.com/) + [ESLint](https://marketplace.visualstudio.com/items?itemName=dbaeumer.vscode-eslint) + [Prettier](https://marketplace.visualstudio.com/items?itemName=esbenp.prettier-vscode)

## Project Setup

### Install

```bash
$ npm install
```

### Development

```bash
$ npm run dev
```

### Build

```bash
# For Windows
$ npm run build:win

# For macOS, Windows, and Linux
$ npm run build:mac

# For Linux
$ npm run build:linux
```
