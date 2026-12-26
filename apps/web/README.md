# AirQR Web

## Dev

```bash
npm run dev
```

## Lint

Run `npm run lint:cached` for repeated checks while editing. ESLint checks file contents against its cache in `node_modules/.cache/airqr-eslint`. Oxlint still checks the entire project. Delete the cache file after changing ESLint plugins if you keep the same `node_modules` directory.

Use `npm run lint` for a fresh check before shipping.

## Production build

```bash
npm run build
npm run preview
```

## Python bundle (offline runtime)

```bash
python ../../build/python_bundle.py
```

Output:

- `dist/web-python`

## Single-file HTML

From the repo root:

```bash
python build/web_singlefile.py
```
