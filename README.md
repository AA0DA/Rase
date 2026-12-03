# Rase

Éditeur d'images dans le navigateur pour rogner, annoter et effacer des zones avant de partager une capture.

- Coller (`Ctrl+V`), glisser-déposer ou ouvrir une image
- Copier le résultat dans le presse-papiers (`Ctrl+C`) ou le télécharger en PNG ou JPEG
- Effacer une zone : couleur unie, fond automatique, mosaïque factice ou transparence
- Rogner, flèches, lignes, cadres, ovales, crayon, surligneur, texte, numéros
- Déplacer, redimensionner et modifier chaque élément après l'avoir posé

## Confidentialité

Tout le traitement se fait dans le navigateur. La page n'envoie aucune image et ne charge aucune ressource externe. Seuls les réglages des outils (couleurs, tailles) sont gardés dans le stockage local.

L'image copiée ou téléchargée est aplatie : le contenu des zones effacées n'y figure pas, et les métadonnées d'origine ne sont pas reprises.

À garder en tête :

- dans l'éditeur, une zone effacée reste modifiable tant que l'onglet est ouvert ;
- l'image d'origine existe toujours ailleurs (fichier source, historique du presse-papiers) ;
- la taille d'une zone effacée peut donner un indice sur la longueur d'un texte.

## Utilisation

Aucune dépendance ni étape de construction. Pour un essai en local :

```
python -m http.server
```

Puis ouvrir `http://localhost:8000`.

## Mise en ligne avec GitHub Pages

Dans le dépôt : **Settings > Pages > Deploy from a branch**, branche `main`, dossier `/ (root)`.
