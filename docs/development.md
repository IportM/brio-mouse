# Architecture Et Développement

```text
README.md               installation et lancement
AGENTS.md               règles de contribution
docs/                   guides, audits et archives
tools/atlas/            préparation hors ligne des ressources Allen
registration/src/       calculs scientifiques appelés par le serveur
registration/tests/     tests Python synthétiques
registration/resources/ ressources et modèles scientifiques
web/src/                interface React / TypeScript / Three.js
web/server/             API, sessions, fichiers, file d'attente et sécurité
web/scripts/            installation et maintenance du site souris
web/tests/              tests unitaires et navigateur synthétiques
web/public/atlas/       ressources Allen servies au navigateur
```

Le navigateur effectue le rendu 2D/3D. Le serveur organise les sessions et lance
les scripts Python pour préparer les images, recaler Allen, projeter la
connectivité et extraire des valeurs. Leurs chemins et formats ne sont pas modifiés
par ce rangement. Les composants partagés utilisés par Allen et les images
natives restent dans `web/src/` ; il n'y a pas de refonte du frontend ici.

## Vérification

Depuis `web/` :

```bash
npx --yes pnpm@10 test
npx --yes pnpm@10 run build
```

Depuis la racine, avec le Python préparé par `setup` :

```powershell
& ".\.venv-registration\Scripts\python.exe" -m unittest discover -s registration/tests
& ".\.venv-registration\Scripts\python.exe" -m unittest discover -s tools/atlas/tests
```

Sur Mac/Linux, utiliser `.venv-registration/bin/python` à la place.
Les tests navigateur sont optionnels si Playwright et son navigateur ne sont pas
installés. Ne pas importer de fichiers utilisateur ni lancer de recalage réel
pour tester le code : utiliser les fixtures synthétiques. La validation anatomique
reste manuelle.

## Séparation Des Projets

MouseBrainStudio ne contient plus l'interface, le serveur, les conversions ou les tests
propres à la dissection. Ils sont conservés dans le dépôt autonome
[BraDIPhoStudio](https://github.com/IportM/BraDIPhoStudio), y compris ses tests
Python et outils de publication de données.

Les publications BraDiPho existantes restent dans les releases GitHub de MouseBrainStudio :
retirer le code du dépôt ne supprime pas les fichiers d'une release. Le programme
de téléchargement de BraDIPhoStudio continue d'utiliser leurs adresses et
empreintes historiques. Ne pas supprimer ces releases.

Le code temporaire `dissection/` n'est plus suivi par Git. D'éventuels caches de
compilation locaux à cet endroit sont ignorés et ne sont pas des données à migrer.
Les anciens dossiers `Mesh/`, `Bradipho/` et les données de sessions restent
préservés sur le disque ; ils ne sont pas attribués à un nouveau navigateur.
Voir [la gestion des sessions](server.md) avant toute opération sur les fichiers.
