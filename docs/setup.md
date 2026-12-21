# Installation Et Python

L'installation normale est dans le [README](../README.md) : `setup` prépare le Python
local `.venv-registration`; `doctor` vérifie les bibliothèques et ressources sans
lancer d'import ni de recalage. Python 3.12 en 64 bits est requis.

Sur Linux, installer aussi le support `venv` de Python 3.12 et `libgomp1`.
Sur Mac Intel, macOS 15 minimum est requis par l'environnement scientifique actuel.

## Python Déjà Installé

Pour réutiliser un environnement compatible et complet, définir son exécutable
avant de lancer le serveur :

```bash
# Mac / Linux
export GAMEBRAIN_PYTHON=/chemin/vers/python
```

```powershell
# Windows
$env:GAMEBRAIN_PYTHON = "C:\chemin\vers\python.exe"
```

Ne pas copier un environnement virtuel entre machines. Sans choix explicite, le
site vérifie le Python local, les environnements actifs et ceux du PATH. ANTs en
ligne de commande ne remplace pas la bibliothèque Python `antspyx`.

`setup` et `doctor` ciblent `.venv-registration`, sauf si `GAMEBRAIN_PYTHON` est
défini. Exécuter `setup` avec ce choix explicite peut modifier cet environnement ;
ne pas le faire dans l'environnement personnalisé d'un collègue sans son accord.

## Python Absent Sur Mac

```bash
curl -LsSf https://astral.sh/uv/install.sh | sh
export PATH="$HOME/.local/bin:$PATH"
uv python install 3.12
python3.12 --version
```

Puis reprendre l'installation du README. Après une erreur, conserver le journal
et ne pas enchaîner les étapes tant que la commande n'a pas réussi.

## Installation Existante

Arrêter le serveur avant de mettre à jour le code. L'ancien dépôt GameBrain est
devenu MouseBrainStudio ; il n'est pas nécessaire de renommer son dossier local :

```bash
git remote set-url origin https://github.com/IportM/MouseBrainStudio.git
git switch main
git pull --ff-only
cd web
npx --yes pnpm@10 install
npx --yes pnpm@10 run dev --host 127.0.0.1 --port 5173
```

Conserver les cookies et les dossiers de données. Le nettoyage du code ne déplace
pas `.gb`, les imports, les recalages, `Diff`, `Mesh` ou `Bradipho`.
Les anciennes commandes de dissection s'utilisent désormais dans le dépôt
[BraDIPhoStudio](https://github.com/IportM/BraDIPhoStudio), qui conserve ses
propres outils de téléchargement et de maintenance.
