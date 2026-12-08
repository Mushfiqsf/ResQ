# ResQ Nexus showcase

Deploy the ResQ Nexus showcase to Vercel as an interactive demo. It includes the incident map, Land, Air, Water, Heat & gas and SOS scenarios, the virtual rescue route, the Project & Features page, and the Developers page with the student details from the project proposal. Sample incidents and settings are saved in each visitor’s browser.

## Upload these files to GitHub

Extract `resq-nexus-showcase-github.zip` into a folder and open that folder. Add its contents to the root of an empty GitHub repo. Keep the `public/` folder intact.

```text
public/
  index.html
  relay.html
  setup.html
  assets/
vercel.json
README.md
.gitignore
```

One way to upload from a terminal is to create an empty GitHub repo first, then run the commands below in the extracted folder. Replace the URL with your repository’s URL.

```sh
git init -b main
git add public vercel.json README.md .gitignore
git commit -m "Add ResQ Nexus dashboard demo"
git remote add origin https://github.com/YOUR-USERNAME/resq-nexus.git
git push -u origin main
```

For browser upload, use **Add file → Upload files** and drop `public/` with the root files into the repository. Confirm GitHub shows `vercel.json` next to `public/` at the top level.

## Deploy on Vercel

1. Select **Add New → Project** in Vercel and import your GitHub repo.
2. Use **Other** as the framework preset. Keep the repo root as **Root Directory** and the build command empty. `vercel.json` sets the output directory to `public`.
3. Select **Deploy**. Open the resulting `*.vercel.app` URL and try **Simulate incident**.
4. Push future changes to the connected branch to update the deployment.

The website needs no environment variables. Its map requests OpenStreetMap tiles over the internet.

## Connect real ESP32 boards

Use the original ResQ Nexus hardware package for `server.py`, the original `web/` folder, and `firmware/`. Run that Python server on a computer or VM with persistent SQLite storage. The server provides the live ingestion API, operator dashboard, and phone relay. Set the ESP32’s `SERVER_URL` to the hardware server’s trusted HTTPS address. Android Chrome also uses that HTTPS address for its Bluetooth relay.

This Vercel package contains the public demo. Keep generated `config.json`, `firmware/src/resq_config.h`, Wi-Fi credentials, API tokens, and live databases private.

[Official Vercel documentation for Git deployments](https://vercel.com/docs/git/vercel-for-github)
