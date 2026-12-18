# BRIO Mouse

**BRIO - Brain Research, Imaging and Observation.**
Atlas Allen, images natives, recalage, tractographie et connectivité chez la souris.

## Installation Et Lancement

Prérequis : Git, Node.js **22.12+** avec npm et Python **3.12 en 64 bits**.
Sur Mac Intel : macOS 15 minimum. Sous Linux : support `venv` et `libgomp1`.

```bash
git clone https://github.com/IportM/brio-mouse.git
cd brio-mouse/web
npx --yes pnpm@10 install
npx --yes pnpm@10 run setup
npx --yes pnpm@10 run dev --host 127.0.0.1 --port 5173
```

Ouvrir [http://127.0.0.1:5173/](http://127.0.0.1:5173/). **Ctrl+C** arrête le site.
Pour les lancements suivants, seule la dernière commande est nécessaire.
`npx --yes pnpm@10 run doctor` vérifie l'installation sans lancer de calcul.

Les dossiers et cookies des installations existantes doivent être conservés pour
retrouver leurs données. Inutile de renommer un ancien dossier GameBrain.

## Documentation

- [Installation, mise à jour et Python existant](docs/setup.md)
- [Architecture et tests](docs/development.md)
- [Serveur, sessions privées et partage HTTPS](docs/server.md)
- [Maintenance des ressources Allen](docs/maintenance.md)
- [Audits, performances et historique](docs/README.md)

Les meshes et epochs de dissection s'utilisent dans l'application indépendante
[BRIO Dissection](https://github.com/IportM/brio-dissection).
