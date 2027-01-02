# PullUp!

https://pullup.website

## Web development

Edit the modular sources in [src/](src/README.md), not the generated `index.html`.

```sh
node scripts/build-web.mjs
node scripts/build-web.mjs --check
```

Commit source and generated HTML together. The existing web deployment still receives the self-contained root `index.html`.
