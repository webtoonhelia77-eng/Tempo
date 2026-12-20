# Tempo

Lecteur mobile de fichiers audio MP3 et de vidéos MP4, construit avec Expo et React Native.

## Fonctionnalités

- Import de plusieurs fichiers depuis l’appareil
- Détection des MP3 et MP4 du dossier Téléchargements sur Android
- Bibliothèque avec filtres audio et vidéo
- Création, modification et suppression de playlists conservées sur l’appareil
- Lecture audio avec pause, reprise, avance/recul de 15 secondes et recherche
- Lecture successive des pistes d’une playlist, audio ou vidéo
- Boucle du morceau en cours ou boucle complète de la playlist
- Lecture audio en arrière-plan et contrôles sur l’écran de verrouillage Android
- Lecture vidéo avec commandes natives
- Lecture locale : les fichiers ne sont pas envoyés à un serveur

## Démarrer

```sh
npm install
npx expo start
```

Ouvrez ensuite le projet sur un appareil ou un émulateur via Expo. Le scan de
Téléchargements et ses permissions nécessitent une compilation native Android ;
sur iOS, les fichiers restent accessibles via le bouton d’import.
