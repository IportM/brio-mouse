# Maintenance Des Ressources Allen

Les scripts hors ligne sont dans `tools/atlas/`. Ils ne sont pas lancés au
démarrage du site. Une installation normale utilise les ressources déjà fournies.

Depuis la racine, avec l'environnement adapté à ces outils :

```bash
python -m pip install -r tools/atlas/requirements.txt
python tools/atlas/check_brainglobe_atlas.py
python tools/atlas/inspect_brainglobe_regions.py
```

Ces commandes de maintenance peuvent télécharger/lire l'atlas ; les scripts
`export_*` peuvent régénérer des fichiers publics. Ne pas les lancer pour une
simple vérification de compilation ou sans sauvegarde des sorties concernées.

| Script | Rôle |
| --- | --- |
| `check_brainglobe_atlas.py` | Prépare/vérifie la source BrainGlobe locale |
| `inspect_brainglobe_regions.py` | Inspecte les structures et leurs maillages |
| `export_web_mesh.py` | Exporte les grandes familles Allen |
| `export_detailed_meshes.py` | Exporte les régions détaillées |
| `export_web_slice.py` | Prépare les coupes anatomiques multirésolution |
| `export_detailed_annotations.py` | Prépare les masques et contours détaillés |

Les entrées restent dans `data-source/`, les sorties dans `web/public/atlas/`.
Le déplacement des scripts conserve ces chemins, les identifiants, les couleurs,
les transformations et les unités. Les dépendances de maintenance sont séparées
du `setup` utilisé par le site.

Les scripts de téléchargement, préparation et publication BraDiPho sont dans
[BraDIPhoStudio](https://github.com/IportM/BraDIPhoStudio/tree/main/docs), même
si les archives existantes restent hébergées dans les releases de MouseBrainStudio.
