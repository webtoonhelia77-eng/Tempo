import { StatusBar } from 'expo-status-bar';
import {
  setAudioModeAsync,
  useAudioPlayer,
  useAudioPlayerStatus,
} from 'expo-audio';
import * as DocumentPicker from 'expo-document-picker';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as MediaLibrary from 'expo-media-library';
import { VideoView, useVideoPlayer } from 'expo-video';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

type MediaKind = 'audio' | 'video';
type MediaFile = {
  uri: string;
  name: string;
  kind: MediaKind;
  size?: number;
  addedAt?: number;
};
type Filter = 'all' | MediaKind;
type SortMode = 'title' | 'added';
type LoopMode = 'off' | 'track' | 'playlist';
type Playlist = {
  id: string;
  name: string;
  tracks: MediaFile[];
};

const PLAYLISTS_STORAGE_KEY = 'tempo.playlists.v1';
const ARTWORK_PALETTES = [
  { background: '#24344A', accent: '#7AB8C8', shade: '#5762A5' },
  { background: '#48333B', accent: '#E59C78', shade: '#AA596B' },
  { background: '#263F3B', accent: '#9CCB97', shade: '#548A87' },
  { background: '#3D3551', accent: '#C4A5E8', shade: '#6F78BD' },
  { background: '#4B4030', accent: '#E1C17A', shade: '#B16F55' },
] as const;

function isMediaFile(value: unknown): value is MediaFile {
  if (!value || typeof value !== 'object') return false;
  const file = value as Record<string, unknown>;
  return (
    typeof file.uri === 'string' &&
    typeof file.name === 'string' &&
    (file.kind === 'audio' || file.kind === 'video') &&
    (file.size === undefined || typeof file.size === 'number') &&
    (file.addedAt === undefined || typeof file.addedAt === 'number')
  );
}

function isPlaylist(value: unknown): value is Playlist {
  if (!value || typeof value !== 'object') return false;
  const playlist = value as Record<string, unknown>;
  return (
    typeof playlist.id === 'string' &&
    typeof playlist.name === 'string' &&
    Array.isArray(playlist.tracks) &&
    playlist.tracks.every(isMediaFile)
  );
}

function formatTime(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = Math.floor(seconds % 60);
  return `${minutes}:${remainingSeconds.toString().padStart(2, '0')}`;
}

function getMediaKind(name: string): MediaKind | null {
  const extension = name.split('.').pop()?.toLowerCase();
  if (extension === 'mp3') return 'audio';
  if (extension === 'mp4') return 'video';
  return null;
}

function getArtworkPalette(name: string) {
  let hash = 0;
  for (let index = 0; index < name.length; index += 1) {
    hash = (hash * 31 + name.charCodeAt(index)) >>> 0;
  }
  return ARTWORK_PALETTES[hash % ARTWORK_PALETTES.length];
}

function getArtworkMonogram(name: string) {
  const title = name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
  const initials = title
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word.charAt(0))
    .join('')
    .toUpperCase();
  return initials || 'MP';
}

function TrackArtwork({ item, large = false }: { item: MediaFile; large?: boolean }) {
  const palette = getArtworkPalette(item.name);
  return (
    <View
      accessible={false}
      style={[
        styles.trackArtwork,
        large && styles.largeArtwork,
        { backgroundColor: palette.background },
      ]}
    >
      <View pointerEvents="none" style={[styles.artworkOrb, { backgroundColor: palette.accent }]} />
      <View pointerEvents="none" style={[styles.artworkStripe, { backgroundColor: palette.shade }]} />
      <Text style={[styles.artworkInitials, large && styles.largeArtworkInitials]}>
        {getArtworkMonogram(item.name)}
      </Text>
      <Text style={[styles.artworkType, large && styles.largeArtworkType]}>
        {item.kind === 'audio' ? 'MP3' : 'MP4'}
      </Text>
    </View>
  );
}

function normalizeFolderName(name: string) {
  return name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function getNextPlaylistTrack(
  playlist: Playlist,
  currentUri: string,
  loopMode: LoopMode,
): MediaFile | null {
  const currentIndex = playlist.tracks.findIndex((item) => item.uri === currentUri);
  if (currentIndex < 0) return null;
  return playlist.tracks[currentIndex + 1] ??
    (loopMode === 'playlist' ? playlist.tracks[0] ?? null : null);
}

export default function App() {
  const [mediaFiles, setMediaFiles] = useState<MediaFile[]>([]);
  const [selectedUri, setSelectedUri] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [sortMode, setSortMode] = useState<SortMode>('added');
  const [progressWidth, setProgressWidth] = useState(0);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string | null>(null);
  const [playingPlaylistId, setPlayingPlaylistId] = useState<string | null>(null);
  const [showPlaylists, setShowPlaylists] = useState(false);
  const [isEditingPlaylist, setIsEditingPlaylist] = useState(false);
  const [draftPlaylistId, setDraftPlaylistId] = useState<string | null>(null);
  const [playlistName, setPlaylistName] = useState('');
  const [draftTrackUris, setDraftTrackUris] = useState<string[]>([]);
  const [isScanning, setIsScanning] = useState(false);
  const [loopMode, setLoopMode] = useState<LoopMode>('off');
  const player = useAudioPlayer(null);
  const audioStatus = useAudioPlayerStatus(player);
  const videoPlayer = useVideoPlayer(null);
  const playbackQueue = useRef({
    loopMode,
    mediaFiles,
    playingPlaylistId,
    playlists,
    selectedUri,
  });
  const awaitingAudioStart = useRef(false);
  const lastFinishedUri = useRef<string | null>(null);
  const selectedMedia =
    mediaFiles.find((item) => item.uri === selectedUri) ??
    playlists.flatMap((playlist) => playlist.tracks).find((item) => item.uri === selectedUri) ??
    null;
  const selectedPlaylist = playlists.find((item) => item.id === selectedPlaylistId) ?? null;
  const visibleMedia = useMemo(() => {
    const filtered = mediaFiles.filter((item) => filter === 'all' || item.kind === filter);
    return filtered.sort((first, second) => {
      if (sortMode === 'title') {
        return first.name.localeCompare(second.name, 'fr', {
          numeric: true,
          sensitivity: 'base',
        });
      }
      return (second.addedAt ?? 0) - (first.addedAt ?? 0);
    });
  }, [filter, mediaFiles, sortMode]);
  const progress = audioStatus.duration
    ? Math.min(audioStatus.currentTime / audioStatus.duration, 1)
    : 0;

  const playMedia = useCallback(
    (item: MediaFile, playlistId: string | null = null) => {
      playbackQueue.current = {
        ...playbackQueue.current,
        playingPlaylistId: playlistId,
        selectedUri: item.uri,
      };
      lastFinishedUri.current = null;
      awaitingAudioStart.current = item.kind === 'audio';
      setSelectedUri(item.uri);
      setPlayingPlaylistId(playlistId);
      if (item.kind === 'audio') {
        videoPlayer.pause();
        player.replace(item.uri);
        player.setActiveForLockScreen(
          true,
          { title: item.name, artist: 'Tempo · Fichier local' },
          {
            showSeekBackward: true,
            showSeekForward: true,
            showNextTrack: playlistId !== null,
            showPreviousTrack: playlistId !== null,
            seekBackwardIntervalSeconds: 15,
            seekForwardIntervalSeconds: 15,
          },
        );
        player.play();
      } else {
        player.pause();
        videoPlayer.replace(item.uri);
        videoPlayer.play();
      }
    },
    [player, videoPlayer],
  );

  useEffect(() => {
    let active = true;
    void setAudioModeAsync({
      playsInSilentMode: true,
      shouldPlayInBackground: true,
      interruptionMode: 'doNotMix',
      allowsRecording: false,
    }).catch((error: unknown) => {
      if (active) {
        Alert.alert(
          'Audio indisponible',
          error instanceof Error ? error.message : 'Le mode audio n’a pas pu être activé.',
        );
      }
    });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (audioStatus.error) {
      Alert.alert('Lecture impossible', audioStatus.error);
    }
  }, [audioStatus.error]);

  const scanDownloads = useCallback(async () => {
    if (Platform.OS !== 'android') {
      Alert.alert(
        'Scan indisponible',
        'Le scan automatique du dossier Téléchargements est disponible sur Android. Vous pouvez importer vos fichiers manuellement.',
      );
      return;
    }

    setIsScanning(true);
    try {
      const permission = await MediaLibrary.requestPermissionsAsync(false, ['audio', 'video']);
      if (!permission.granted) {
        Alert.alert(
          'Accès aux médias refusé',
          'Autorisez l’accès aux fichiers audio et vidéo pour détecter les MP3 et MP4 téléchargés.',
        );
        return;
      }

      const albums = await MediaLibrary.Album.getAll();
      const downloadAlbums: MediaLibrary.Album[] = [];
      for (const album of albums) {
        const title = normalizeFolderName(await album.getTitle());
        if (title.includes('download') || title.includes('telecharg')) {
          downloadAlbums.push(album);
        }
      }

      if (downloadAlbums.length === 0) {
        Alert.alert(
          'Dossier introuvable',
          'Aucun dossier Téléchargements n’a été trouvé dans la médiathèque de l’appareil.',
        );
        return;
      }

      const downloadedAssets = (await Promise.all(
        downloadAlbums.map((album) => album.getAssets()),
      )).flat();
      const addedAt = Date.now();
      const downloadedFiles = await Promise.all(
        downloadedAssets.map(async (asset): Promise<MediaFile | null> => {
          const name = await asset.getFilename();
          const kind = getMediaKind(name);
          if (!kind) return null;
          const uri = await asset.getUri();
          return { uri, name, kind, addedAt };
        }),
      );
      const supportedFiles = downloadedFiles.filter((item): item is MediaFile => item !== null);

      setMediaFiles((current) => {
        const knownUris = new Set(current.map((item) => item.uri));
        return [
          ...current,
          ...supportedFiles.filter((item) => !knownUris.has(item.uri)),
        ];
      });

      if (supportedFiles.length === 0) {
        Alert.alert('Aucun média trouvé', 'Le dossier Téléchargements ne contient aucun MP3 ou MP4.');
      }
    } catch (error) {
      Alert.alert(
        'Scan impossible',
        error instanceof Error ? error.message : 'Une erreur inattendue est survenue.',
      );
    } finally {
      setIsScanning(false);
    }
  }, []);

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const timer = setTimeout(() => void scanDownloads(), 0);
    return () => clearTimeout(timer);
  }, [scanDownloads]);

  useEffect(() => {
    let active = true;
    const loadPlaylists = async () => {
      try {
        const stored = await AsyncStorage.getItem(PLAYLISTS_STORAGE_KEY);
        if (stored === null) return;
        const parsed: unknown = JSON.parse(stored);
        if (!Array.isArray(parsed) || !parsed.every(isPlaylist)) {
          throw new Error('Les playlists enregistrées sont dans un format invalide.');
        }
        if (active) setPlaylists(parsed);
      } catch (error) {
        Alert.alert(
          'Chargement des playlists impossible',
          error instanceof Error ? error.message : 'Une erreur inattendue est survenue.',
        );
      }
    };
    void loadPlaylists();
    return () => {
      active = false;
    };
  }, []);

  const savePlaylists = async (updatedPlaylists: Playlist[]) => {
    try {
      await AsyncStorage.setItem(PLAYLISTS_STORAGE_KEY, JSON.stringify(updatedPlaylists));
      setPlaylists(updatedPlaylists);
      return true;
    } catch (error) {
      Alert.alert(
        'Enregistrement impossible',
        error instanceof Error ? error.message : 'Une erreur inattendue est survenue.',
      );
      return false;
    }
  };

  const startPlaylistCreation = () => {
    setDraftPlaylistId(null);
    setPlaylistName('');
    setDraftTrackUris([]);
    setIsEditingPlaylist(true);
  };

  const startAddingToPlaylist = (playlist: Playlist) => {
    setDraftPlaylistId(playlist.id);
    setPlaylistName(playlist.name);
    setDraftTrackUris(playlist.tracks.map((track) => track.uri));
    setIsEditingPlaylist(true);
  };

  const savePlaylistDraft = async () => {
    const name = playlistName.trim();
    if (!name) {
      Alert.alert('Nom requis', 'Donnez un nom à votre playlist.');
      return;
    }

    const previousTracks = playlists.find((item) => item.id === draftPlaylistId)?.tracks ?? [];
    const tracks = draftTrackUris
      .map((uri) =>
        mediaFiles.find((item) => item.uri === uri) ??
        previousTracks.find((item) => item.uri === uri),
      )
      .filter((item): item is MediaFile => item !== undefined);
    const id = draftPlaylistId ?? `playlist-${Date.now()}`;
    const updatedPlaylist = { id, name, tracks };
    const updatedPlaylists = draftPlaylistId
      ? playlists.map((item) => (item.id === id ? updatedPlaylist : item))
      : [...playlists, updatedPlaylist];
    if (!(await savePlaylists(updatedPlaylists))) return;
    setSelectedPlaylistId(id);
    setIsEditingPlaylist(false);
  };

  const deletePlaylist = (playlist: Playlist) => {
    Alert.alert('Supprimer la playlist ?', `« ${playlist.name} » sera supprimée.`, [
      { text: 'Annuler', style: 'cancel' },
      {
        text: 'Supprimer',
        style: 'destructive',
        onPress: async () => {
          const saved = await savePlaylists(playlists.filter((item) => item.id !== playlist.id));
          if (!saved) return;
          if (selectedPlaylistId === playlist.id) setSelectedPlaylistId(null);
          if (playingPlaylistId === playlist.id) setPlayingPlaylistId(null);
        },
      },
    ]);
  };

  const playPlaylist = (playlist: Playlist) => {
    if (playlist.tracks.length === 0) {
      Alert.alert('Playlist vide', 'Ajoutez des fichiers avant de lancer la lecture.');
      return;
    }
    setSelectedPlaylistId(playlist.id);
    playMedia(playlist.tracks[0], playlist.id);
  };

  useEffect(() => {
    playbackQueue.current = {
      loopMode,
      mediaFiles,
      playingPlaylistId,
      playlists,
      selectedUri,
    };
  }, [loopMode, mediaFiles, playingPlaylistId, playlists, selectedUri]);

  useEffect(() => {
    const subscription = player.addListener('playbackStatusUpdate', (status) => {
      const { loopMode: currentLoopMode, mediaFiles: currentMediaFiles, playingPlaylistId: currentPlaylistId, playlists: currentPlaylists, selectedUri: currentUri } =
        playbackQueue.current;
      if (!currentUri) return;

      const currentTrack =
        currentPlaylists
          .flatMap((playlist) => playlist.tracks)
          .find((item) => item.uri === currentUri) ??
        currentMediaFiles.find((item) => item.uri === currentUri);
      if (currentTrack?.kind !== 'audio') return;

      if (!status.didJustFinish) {
        awaitingAudioStart.current = false;
        lastFinishedUri.current = null;
        return;
      }
      if (awaitingAudioStart.current || lastFinishedUri.current === currentUri) {
        return;
      }
      lastFinishedUri.current = currentUri;

      if (currentLoopMode === 'track') {
        const track =
          currentPlaylists
            .flatMap((playlist) => playlist.tracks)
            .find((item) => item.uri === currentUri) ??
          currentMediaFiles.find((item) => item.uri === currentUri);
        if (track) {
          playMedia(track, currentPlaylistId);
          return;
        }
      }
      if (!currentPlaylistId) return;
      const playlist = currentPlaylists.find((item) => item.id === currentPlaylistId);
      const nextTrack = playlist
        ? getNextPlaylistTrack(playlist, currentUri, currentLoopMode)
        : null;
      if (nextTrack) playMedia(nextTrack, currentPlaylistId);
    });
    return () => subscription.remove();
  }, [playMedia, player]);

  useEffect(() => {
    const subscription = videoPlayer.addListener('playToEnd', () => {
      const { loopMode: currentLoopMode, mediaFiles: currentMediaFiles, playingPlaylistId: currentPlaylistId, playlists: currentPlaylists, selectedUri: currentUri } =
        playbackQueue.current;
      if (!currentUri) return;
      if (currentLoopMode === 'track') {
        const track =
          currentPlaylists
            .flatMap((playlist) => playlist.tracks)
            .find((item) => item.uri === currentUri) ??
          currentMediaFiles.find((item) => item.uri === currentUri);
        if (track) {
          playMedia(track, currentPlaylistId);
          return;
        }
      }
      if (!currentPlaylistId) return;
      const playlist = currentPlaylists.find((item) => item.id === currentPlaylistId);
      const nextTrack = playlist
        ? getNextPlaylistTrack(playlist, currentUri, currentLoopMode)
        : null;
      if (nextTrack) playMedia(nextTrack, currentPlaylistId);
    });
    return () => subscription.remove();
  }, [playMedia, videoPlayer]);

  const importMedia = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['audio/*', 'video/mp4'],
        copyToCacheDirectory: true,
        multiple: true,
      });

      if (result.canceled) return;

      const imported: MediaFile[] = [];
      const unsupported: string[] = [];
      const addedAt = Date.now();

      for (const asset of result.assets) {
        const kind = getMediaKind(asset.name);
        if (!kind) {
          unsupported.push(asset.name);
          continue;
        }
        imported.push({
          uri: asset.uri,
          name: asset.name,
          kind,
          size: asset.size,
          addedAt,
        });
      }

      if (unsupported.length > 0) {
        Alert.alert(
          'Format non pris en charge',
          `Seuls les fichiers MP3 et MP4 sont acceptés. Fichier ignoré : ${unsupported.join(', ')}`,
        );
      }

      if (imported.length > 0) {
        setMediaFiles((current) => {
          const knownUris = new Set(current.map((item) => item.uri));
          return [...current, ...imported.filter((item) => !knownUris.has(item.uri))];
        });
        if (!selectedUri) playMedia(imported[0]);
      }
    } catch (error) {
      Alert.alert(
        'Import impossible',
        error instanceof Error ? error.message : 'Une erreur inattendue est survenue.',
      );
    }
  };

  const toggleDraftTrack = (uri: string) => {
    setDraftTrackUris((current) =>
      current.includes(uri) ? current.filter((item) => item !== uri) : [...current, uri],
    );
  };

  const removePlaylistTrack = (playlist: Playlist, uri: string) => {
    const updatedPlaylist = {
      ...playlist,
      tracks: playlist.tracks.filter((track) => track.uri !== uri),
    };
    void savePlaylists(playlists.map((item) => (item.id === playlist.id ? updatedPlaylist : item)));
  };

  const seekAudio = (locationX: number, width: number) => {
    if (!audioStatus.duration || width <= 0) return;
    const position = Math.max(0, Math.min(locationX / width, 1));
    void player.seekTo(position * audioStatus.duration);
  };

  return (
    <SafeAreaView style={styles.screen}>
      <StatusBar style="light" />
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.topBar}>
          <View style={styles.brand}>
            <View style={styles.brandMark}><Text style={styles.brandGlyph}>♫</Text></View>
            <Text style={styles.brandName}>tempo</Text>
          </View>
          <View style={styles.localBadge}>
            <View style={styles.localBadgeDot} />
            <Text style={styles.localBadgeText}>LECTEUR LOCAL</Text>
          </View>
        </View>

        <View style={styles.intro}>
          <View style={styles.introHeader}>
            <Text style={styles.eyebrow}>TON ESPACE SONORE</Text>
            <View style={styles.heroMark}>
              <Text style={styles.heroMarkGlyph}>♫</Text>
            </View>
          </View>
          <Text style={styles.title}>Ta musique,{'\n'}à ton rythme.</Text>
          <Text style={styles.subtitle}>
            Retrouve tes fichiers, crée tes playlists et écoute sans interruption.
          </Text>
          <View style={styles.heroStats}>
            <View style={styles.heroStat}>
              <Text style={styles.heroStatValue}>{mediaFiles.length}</Text>
              <Text style={styles.heroStatLabel}>FICHIERS</Text>
            </View>
            <View style={styles.heroStatDivider} />
            <View style={styles.heroStat}>
              <Text style={styles.heroStatValue}>{playlists.length}</Text>
              <Text style={styles.heroStatLabel}>PLAYLISTS</Text>
            </View>
          </View>
        </View>

        <Pressable
          accessibilityRole="button"
          onPress={importMedia}
          style={({ pressed }) => [styles.importButton, pressed && styles.pressed]}
        >
          <Text style={styles.importIcon}>＋</Text>
          <Text style={styles.importText}>Importer des fichiers</Text>
        </Pressable>

        <View style={styles.modeTabs}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: !showPlaylists }}
            onPress={() => setShowPlaylists(false)}
            style={[styles.modeTab, !showPlaylists && styles.modeTabActive]}
          >
            <Text style={[styles.modeTabText, !showPlaylists && styles.modeTabTextActive]}>
              Bibliothèque
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: showPlaylists }}
            onPress={() => setShowPlaylists(true)}
            style={[styles.modeTab, showPlaylists && styles.modeTabActive]}
          >
            <Text style={[styles.modeTabText, showPlaylists && styles.modeTabTextActive]}>
              Playlists ({playlists.length})
            </Text>
          </Pressable>
        </View>

        {!showPlaylists ? (
          <>
            <View style={styles.libraryHeader}>
              <View>
                <Text style={styles.sectionTitle}>Ma bibliothèque</Text>
                <Text style={styles.libraryCount}>
                  {mediaFiles.length} {mediaFiles.length === 1 ? 'fichier' : 'fichiers'}
                </Text>
              </View>
              <View style={styles.filters}>
                {(['all', 'audio', 'video'] as const).map((item) => {
                  const label = item === 'all' ? 'Tout' : item === 'audio' ? 'Audio' : 'Vidéo';
                  return (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ selected: filter === item }}
                      key={item}
                      onPress={() => setFilter(item)}
                      style={[styles.filterButton, filter === item && styles.filterButtonActive]}
                    >
                      <Text style={[styles.filterText, filter === item && styles.filterTextActive]}>
                        {label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
            <View style={styles.sortRow}>
              <Text style={styles.sortLabel}>TRIER PAR</Text>
              <View style={styles.sortOptions}>
                {([
                  ['added', 'Ajout récent'],
                  ['title', 'Titre A–Z'],
                ] as const).map(([mode, label]) => (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ selected: sortMode === mode }}
                    key={mode}
                    onPress={() => setSortMode(mode)}
                    style={[styles.sortOption, sortMode === mode && styles.sortOptionActive]}
                  >
                    <Text style={[styles.sortOptionText, sortMode === mode && styles.sortOptionTextActive]}>
                      {label}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
            {Platform.OS === 'android' && (
              <Pressable
                accessibilityRole="button"
                disabled={isScanning}
                onPress={() => void scanDownloads()}
                style={({ pressed }) => [styles.scanButton, pressed && styles.pressed]}
              >
                <Text style={styles.scanButtonText}>
                  {isScanning ? 'Recherche dans Téléchargements…' : 'Actualiser Téléchargements'}
                </Text>
              </Pressable>
            )}

            {visibleMedia.length === 0 ? (
              <View style={styles.emptyState}>
                <Text style={styles.emptyIcon}>♫</Text>
                <Text style={styles.emptyTitle}>
                  {mediaFiles.length === 0 ? 'Votre bibliothèque vous attend' : 'Aucun fichier ici'}
                </Text>
                <Text style={styles.emptyText}>
                  {mediaFiles.length === 0
                    ? 'Ajoutez un fichier MP3 ou MP4 depuis votre appareil pour commencer.'
                    : 'Essayez un autre filtre ou importez un nouveau fichier.'}
                </Text>
              </View>
            ) : (
              <View style={styles.trackList}>
                {visibleMedia.map((item, index) => {
                  const isSelected = selectedMedia?.uri === item.uri;
                  return (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Lire ${item.name}`}
                      key={item.uri}
                      onPress={() => playMedia(item)}
                      style={({ pressed }) => [
                        styles.trackRow,
                        isSelected && styles.trackRowSelected,
                        pressed && styles.pressed,
                      ]}
                    >
                      <TrackArtwork item={item} />
                      <View style={styles.trackInfo}>
                        <Text numberOfLines={1} style={styles.trackName}>{item.name}</Text>
                        <Text style={styles.trackMeta}>
                          {item.kind === 'audio' ? 'AUDIO · MP3' : 'VIDÉO · MP4'}
                          {item.size ? ` · ${(item.size / (1024 * 1024)).toFixed(1)} Mo` : ''}
                        </Text>
                      </View>
                      <Text style={styles.trackIndex}>
                        {isSelected && audioStatus.playing ? '♫' : `0${index + 1}`}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            )}
          </>
        ) : isEditingPlaylist ? (
          <View style={styles.playlistPanel}>
            <Text style={styles.sectionTitle}>
              {draftPlaylistId ? 'Modifier la playlist' : 'Nouvelle playlist'}
            </Text>
            <TextInput
              accessibilityLabel="Nom de la playlist"
              onChangeText={setPlaylistName}
              placeholder="Nom de la playlist"
              placeholderTextColor="#777782"
              value={playlistName}
              style={styles.playlistInput}
            />
            <Text style={styles.playlistHint}>
              {draftTrackUris.length} fichier{draftTrackUris.length === 1 ? '' : 's'} sélectionné
              {draftTrackUris.length === 1 ? '' : 's'}
            </Text>
            {mediaFiles.length === 0 ? (
              <Text style={styles.emptyText}>Importez ou détectez des fichiers avant de les ajouter.</Text>
            ) : (
              <View style={styles.trackList}>
                {mediaFiles.map((item) => {
                  const isIncluded = draftTrackUris.includes(item.uri);
                  return (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ selected: isIncluded }}
                      key={item.uri}
                      onPress={() => toggleDraftTrack(item.uri)}
                      style={[styles.trackRow, isIncluded && styles.trackRowSelected]}
                    >
                      <TrackArtwork item={item} />
                      <Text numberOfLines={1} style={[styles.trackName, styles.draftTrackName]}>
                        {item.name}
                      </Text>
                      <Text style={styles.trackIndex}>{isIncluded ? '✓' : '+'}</Text>
                    </Pressable>
                  );
                })}
              </View>
            )}
            <View style={styles.playlistActions}>
              <Pressable onPress={() => setIsEditingPlaylist(false)} style={styles.secondaryButton}>
                <Text style={styles.secondaryButtonText}>Annuler</Text>
              </Pressable>
              <Pressable onPress={() => void savePlaylistDraft()} style={styles.primarySmallButton}>
                <Text style={styles.primarySmallButtonText}>Enregistrer</Text>
              </Pressable>
            </View>
          </View>
        ) : selectedPlaylist ? (
          <View style={styles.playlistPanel}>
            <View style={styles.playlistHeader}>
              <Pressable
                accessibilityRole="button"
                onPress={() => setSelectedPlaylistId(null)}
                style={styles.backButton}
              >
                <Text style={styles.secondaryButtonText}>‹ Playlists</Text>
              </Pressable>
              <Text style={styles.sectionTitle}>{selectedPlaylist.name}</Text>
              <Text style={styles.libraryCount}>
                {selectedPlaylist.tracks.length} fichier{selectedPlaylist.tracks.length === 1 ? '' : 's'}
              </Text>
            </View>
            <View style={styles.playlistActions}>
              <Pressable
                onPress={() => playPlaylist(selectedPlaylist)}
                style={styles.primarySmallButton}
              >
                <Text style={styles.primarySmallButtonText}>▶ Lire la playlist</Text>
              </Pressable>
              <Pressable
                onPress={() => startAddingToPlaylist(selectedPlaylist)}
                style={styles.secondaryButton}
              >
                <Text style={styles.secondaryButtonText}>＋ Ajouter</Text>
              </Pressable>
            </View>
            {selectedPlaylist.tracks.length === 0 ? (
              <View style={styles.emptyState}>
                <Text style={styles.emptyText}>Cette playlist est vide. Ajoutez vos fichiers préférés.</Text>
              </View>
            ) : (
              <View style={styles.trackList}>
                {selectedPlaylist.tracks.map((item, index) => (
                  <View key={item.uri} style={styles.trackRow}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Lire ${item.name}`}
                      onPress={() => playMedia(item, selectedPlaylist.id)}
                      style={styles.playlistTrackButton}
                    >
                      <TrackArtwork item={item} />
                      <View style={styles.trackInfo}>
                        <Text numberOfLines={1} style={styles.trackName}>{item.name}</Text>
                        <Text style={styles.trackMeta}>{`PISTE ${index + 1}`}</Text>
                      </View>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Retirer ${item.name} de la playlist`}
                      onPress={() => removePlaylistTrack(selectedPlaylist, item.uri)}
                      style={styles.removeTrackButton}
                    >
                      <Text style={styles.secondaryButtonText}>−</Text>
                    </Pressable>
                  </View>
                ))}
              </View>
            )}
          </View>
        ) : (
          <View style={styles.playlistPanel}>
            <View style={styles.libraryHeader}>
              <Text style={styles.sectionTitle}>Mes playlists</Text>
              <Pressable onPress={startPlaylistCreation} style={styles.primarySmallButton}>
                <Text style={styles.primarySmallButtonText}>＋ Créer</Text>
              </Pressable>
            </View>
            {playlists.length === 0 ? (
              <View style={styles.emptyState}>
                <Text style={styles.emptyIcon}>♫</Text>
                <Text style={styles.emptyTitle}>Aucune playlist</Text>
                <Text style={styles.emptyText}>Créez une playlist pour rassembler vos fichiers favoris.</Text>
              </View>
            ) : (
              <View style={styles.trackList}>
                {playlists.map((playlist) => (
                  <View key={playlist.id} style={styles.playlistCard}>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => setSelectedPlaylistId(playlist.id)}
                      style={styles.playlistCardMain}
                    >
                      <View style={styles.playlistArtwork}>
                        <Text style={styles.trackArtworkText}>♫</Text>
                      </View>
                      <View style={styles.trackInfo}>
                        <Text numberOfLines={1} style={styles.trackName}>{playlist.name}</Text>
                        <Text style={styles.trackMeta}>
                          {playlist.tracks.length} fichier{playlist.tracks.length === 1 ? '' : 's'}
                        </Text>
                      </View>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Lire la playlist ${playlist.name}`}
                      onPress={() => playPlaylist(playlist)}
                      style={styles.playlistControl}
                    >
                      <Text style={styles.trackArtworkText}>▶</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Supprimer la playlist ${playlist.name}`}
                      onPress={() => deletePlaylist(playlist)}
                      style={styles.playlistControl}
                    >
                      <Text style={styles.secondaryButtonText}>×</Text>
                    </Pressable>
                  </View>
                ))}
              </View>
            )}
          </View>
        )}

        {selectedMedia && (
          <View style={styles.playerCard}>
            <View style={styles.playerHeader}>
              <Text style={styles.playerEyebrow}>EN COURS DE LECTURE</Text>
              <Text style={styles.playerType}>{selectedMedia.kind === 'audio' ? 'MP3' : 'MP4'}</Text>
            </View>
            {selectedMedia.kind === 'video' ? (
              <VideoView
                contentFit="contain"
                nativeControls
                player={videoPlayer}
                style={styles.videoView}
              />
            ) : (
              <>
                <TrackArtwork item={selectedMedia} large />
                <Text numberOfLines={1} style={styles.nowPlayingTitle}>{selectedMedia.name}</Text>
                <Text style={styles.nowPlayingArtist}>Fichier local</Text>
                <Pressable
                  accessibilityRole="adjustable"
                  accessibilityLabel="Position dans le morceau"
                  onLayout={(event) => setProgressWidth(event.nativeEvent.layout.width)}
                  onPress={(event) => seekAudio(event.nativeEvent.locationX, progressWidth)}
                  style={styles.progressTrack}
                >
                  <View style={[styles.progressFill, { width: `${progress * 100}%` }]} />
                </Pressable>
                <View style={styles.timeRow}>
                  <Text style={styles.timeText}>{formatTime(audioStatus.currentTime)}</Text>
                  <Text style={styles.timeText}>{formatTime(audioStatus.duration)}</Text>
                </View>
                <View style={styles.loopModes}>
                  {([
                    ['off', 'Désactivée'],
                    ['track', 'Morceau'],
                    ['playlist', 'Playlist'],
                  ] as const).map(([mode, label]) => (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Répétition ${label.toLowerCase()}`}
                      accessibilityState={{ selected: loopMode === mode }}
                      key={mode}
                      onPress={() => setLoopMode(mode)}
                      style={[
                        styles.loopOption,
                        loopMode === mode && styles.loopOptionActive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.loopGlyph,
                          loopMode === mode && styles.loopGlyphActive,
                        ]}
                      >
                        ↻
                      </Text>
                      <Text
                        style={[
                          styles.loopOptionText,
                          loopMode === mode && styles.loopOptionTextActive,
                        ]}
                      >
                        {label}
                      </Text>
                    </Pressable>
                  ))}
                </View>
                <View style={styles.controls}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Reculer de 15 secondes"
                    onPress={() => void player.seekTo(Math.max(0, audioStatus.currentTime - 15))}
                    style={styles.skipButton}
                  >
                    <Text style={styles.skipText}>↶15</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={audioStatus.playing ? 'Mettre en pause' : 'Lire'}
                    onPress={() => (audioStatus.playing ? player.pause() : player.play())}
                    style={styles.playButton}
                  >
                    <Text style={styles.playGlyph}>{audioStatus.playing ? 'Ⅱ' : '▶'}</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Avancer de 15 secondes"
                    onPress={() =>
                      void player.seekTo(Math.min(audioStatus.duration, audioStatus.currentTime + 15))
                    }
                    style={styles.skipButton}
                  >
                    <Text style={styles.skipText}>15↷</Text>
                  </Pressable>
                </View>
              </>
            )}
          </View>
        )}
        <Text style={styles.footer}>Vos fichiers restent sur votre appareil.</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: '#0F1016',
  },
  content: {
    paddingTop: 12,
    paddingHorizontal: 20,
    paddingBottom: 28,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  brand: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  brandMark: {
    width: 34,
    height: 34,
    borderRadius: 12,
    backgroundColor: '#F17859',
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandGlyph: {
    color: '#15151B',
    fontSize: 22,
    fontWeight: '700',
  },
  brandName: {
    color: '#F6F2EE',
    fontSize: 21,
    fontWeight: '700',
    letterSpacing: -0.6,
  },
  localBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 14,
    backgroundColor: '#1C1D25',
    borderWidth: 1,
    borderColor: '#2A2B35',
  },
  localBadgeDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: '#8DD6A8',
  },
  localBadgeText: {
    color: '#A8A6B1',
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1.6,
  },
  intro: {
    marginTop: 26,
    marginBottom: 18,
    padding: 20,
    borderRadius: 25,
    backgroundColor: '#1A1B24',
    borderWidth: 1,
    borderColor: '#2D2E39',
    overflow: 'hidden',
  },
  introHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  heroMark: {
    width: 44,
    height: 44,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#3A2D35',
  },
  heroMarkGlyph: {
    color: '#F17859',
    fontSize: 25,
    fontWeight: '700',
  },
  eyebrow: {
    color: '#F17859',
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.8,
  },
  title: {
    color: '#F6F2EE',
    fontSize: 32,
    fontWeight: '700',
    lineHeight: 37,
    letterSpacing: -1.1,
    marginTop: 15,
  },
  subtitle: {
    color: '#A8A6B1',
    fontSize: 13,
    lineHeight: 19,
    marginTop: 9,
  },
  heroStats: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 18,
    marginTop: 20,
    paddingTop: 15,
    borderTopWidth: 1,
    borderTopColor: '#30313B',
  },
  heroStat: {
    minWidth: 78,
  },
  heroStatValue: {
    color: '#F6F2EE',
    fontSize: 18,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  heroStatLabel: {
    color: '#8E8D97',
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1.2,
    marginTop: 3,
  },
  heroStatDivider: {
    height: 30,
    width: 1,
    backgroundColor: '#3A3B46',
  },
  importButton: {
    backgroundColor: '#F17859',
    minHeight: 58,
    borderRadius: 18,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 9,
    shadowColor: '#F17859',
    shadowOpacity: 0.18,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 3,
  },
  importIcon: {
    color: '#17151A',
    fontSize: 25,
    lineHeight: 27,
  },
  importText: {
    color: '#17151A',
    fontWeight: '700',
    fontSize: 15,
  },
  modeTabs: {
    flexDirection: 'row',
    backgroundColor: '#1C1D25',
    borderRadius: 14,
    padding: 4,
    marginTop: 24,
  },
  modeTab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 38,
    borderRadius: 11,
  },
  modeTabActive: {
    backgroundColor: '#39313A',
  },
  modeTabText: {
    color: '#8E8D97',
    fontSize: 12,
    fontWeight: '600',
  },
  modeTabTextActive: {
    color: '#F6F2EE',
  },
  pressed: {
    opacity: 0.78,
  },
  scanButton: {
    alignSelf: 'flex-start',
    borderRadius: 12,
    backgroundColor: '#1C1D25',
    paddingHorizontal: 12,
    paddingVertical: 9,
    marginBottom: 13,
  },
  scanButtonText: {
    color: '#C5C2C5',
    fontSize: 11,
    fontWeight: '600',
  },
  libraryHeader: {
    marginTop: 33,
    marginBottom: 13,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sectionTitle: {
    color: '#F6F2EE',
    fontSize: 18,
    fontWeight: '700',
  },
  libraryCount: {
    color: '#8E8D97',
    fontSize: 12,
    marginTop: 3,
  },
  sortRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: -2,
    marginBottom: 13,
    gap: 8,
  },
  sortLabel: {
    color: '#777984',
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1.1,
  },
  sortOptions: {
    flexDirection: 'row',
    gap: 4,
    padding: 3,
    borderRadius: 13,
    backgroundColor: '#1C1D25',
  },
  sortOption: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
  },
  sortOptionActive: {
    backgroundColor: '#39313A',
  },
  sortOptionText: {
    color: '#8E8D97',
    fontSize: 10,
    fontWeight: '600',
  },
  sortOptionTextActive: {
    color: '#F6F2EE',
  },
  filters: {
    flexDirection: 'row',
    gap: 5,
  },
  filterButton: {
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderRadius: 12,
  },
  filterButtonActive: {
    backgroundColor: '#292932',
  },
  filterText: {
    color: '#8E8D97',
    fontSize: 11,
    fontWeight: '600',
  },
  filterTextActive: {
    color: '#F6F2EE',
  },
  emptyState: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#2A2B34',
    borderStyle: 'dashed',
    borderRadius: 19,
    minHeight: 175,
    padding: 22,
  },
  emptyIcon: {
    color: '#F17859',
    fontSize: 30,
    marginBottom: 9,
  },
  emptyTitle: {
    color: '#E8E4E2',
    fontSize: 14,
    fontWeight: '700',
  },
  emptyText: {
    color: '#8E8D97',
    fontSize: 12,
    lineHeight: 18,
    textAlign: 'center',
    marginTop: 6,
    maxWidth: 260,
  },
  trackList: {
    gap: 8,
  },
  trackRow: {
    minHeight: 68,
    borderRadius: 16,
    backgroundColor: '#1C1D25',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 11,
    paddingVertical: 9,
    gap: 12,
  },
  trackRowSelected: {
    backgroundColor: '#29252A',
    borderColor: '#603A34',
    borderWidth: 1,
  },
  trackArtwork: {
    width: 48,
    height: 48,
    borderRadius: 13,
    backgroundColor: '#39313A',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    overflow: 'hidden',
  },
  artworkOrb: {
    position: 'absolute',
    top: -12,
    right: -9,
    width: 38,
    height: 38,
    borderRadius: 19,
    opacity: 0.82,
  },
  artworkStripe: {
    position: 'absolute',
    left: 10,
    bottom: -19,
    width: 13,
    height: 72,
    borderRadius: 7,
    opacity: 0.75,
    transform: [{ rotate: '32deg' }],
  },
  artworkInitials: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 0.7,
    zIndex: 1,
  },
  trackArtworkText: {
    color: '#F17859',
    fontSize: 21,
    fontWeight: '700',
  },
  artworkType: {
    position: 'absolute',
    right: 4,
    bottom: 4,
    color: '#FFFFFF',
    fontSize: 6,
    fontWeight: '700',
    letterSpacing: 0.5,
    opacity: 0.82,
  },
  largeArtwork: {
    alignSelf: 'center',
    width: 174,
    height: 174,
    borderRadius: 25,
    marginBottom: 18,
  },
  largeArtworkInitials: {
    fontSize: 54,
    letterSpacing: 2,
  },
  largeArtworkType: {
    right: 12,
    bottom: 10,
    fontSize: 10,
  },
  trackInfo: {
    flex: 1,
    minWidth: 0,
  },
  trackName: {
    color: '#F1EEEC',
    fontSize: 13,
    fontWeight: '600',
  },
  trackMeta: {
    color: '#8E8D97',
    fontSize: 9,
    letterSpacing: 1.1,
    marginTop: 5,
  },
  trackIndex: {
    color: '#8E8D97',
    fontSize: 12,
    minWidth: 20,
    textAlign: 'right',
  },
  playlistPanel: {
    marginTop: 24,
  },
  playlistInput: {
    minHeight: 48,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: '#393A44',
    backgroundColor: '#1C1D25',
    color: '#F6F2EE',
    paddingHorizontal: 14,
    marginTop: 14,
    marginBottom: 12,
  },
  playlistHint: {
    color: '#A8A6B1',
    fontSize: 11,
    marginBottom: 10,
  },
  draftTrackName: {
    flex: 1,
  },
  playlistActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 9,
    marginTop: 14,
    marginBottom: 12,
  },
  primarySmallButton: {
    minHeight: 39,
    paddingHorizontal: 13,
    borderRadius: 12,
    backgroundColor: '#F17859',
    alignItems: 'center',
    justifyContent: 'center',
  },
  primarySmallButtonText: {
    color: '#17151A',
    fontWeight: '700',
    fontSize: 12,
  },
  secondaryButton: {
    minHeight: 39,
    paddingHorizontal: 13,
    borderRadius: 12,
    backgroundColor: '#292932',
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryButtonText: {
    color: '#C5C2C5',
    fontWeight: '600',
    fontSize: 12,
  },
  playlistHeader: {
    gap: 7,
    marginBottom: 12,
  },
  backButton: {
    alignSelf: 'flex-start',
    paddingVertical: 5,
    paddingRight: 10,
  },
  playlistTrackButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minWidth: 0,
  },
  removeTrackButton: {
    width: 36,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playlistCard: {
    minHeight: 68,
    borderRadius: 16,
    backgroundColor: '#1C1D25',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 11,
    paddingVertical: 9,
    gap: 8,
  },
  playlistCardMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minWidth: 0,
  },
  playlistArtwork: {
    width: 48,
    height: 48,
    borderRadius: 13,
    backgroundColor: '#45343B',
    alignItems: 'center',
    justifyContent: 'center',
  },
  playlistControl: {
    width: 38,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playerCard: {
    marginTop: 29,
    padding: 18,
    borderRadius: 23,
    backgroundColor: '#1C1D25',
    borderWidth: 1,
    borderColor: '#2D2E39',
  },
  playerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  playerEyebrow: {
    color: '#A8A6B1',
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1.5,
  },
  playerType: {
    color: '#F17859',
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.2,
  },
  nowPlayingTitle: {
    color: '#F6F2EE',
    fontSize: 16,
    fontWeight: '700',
    textAlign: 'center',
  },
  nowPlayingArtist: {
    color: '#A8A6B1',
    fontSize: 12,
    textAlign: 'center',
    marginTop: 5,
    marginBottom: 21,
  },
  progressTrack: {
    height: 5,
    borderRadius: 4,
    backgroundColor: '#3A3A43',
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 4,
    backgroundColor: '#F17859',
  },
  timeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 8,
  },
  timeText: {
    color: '#8E8D97',
    fontSize: 10,
    fontVariant: ['tabular-nums'],
  },
  controls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 18,
    marginTop: 15,
  },
  skipButton: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  skipText: {
    color: '#C5C2C5',
    fontSize: 13,
    fontWeight: '600',
  },
  loopModes: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 8,
    marginTop: 16,
  },
  loopOption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    minHeight: 34,
    paddingHorizontal: 10,
    borderRadius: 17,
    borderWidth: 1,
    borderColor: '#3A3A43',
  },
  loopOptionActive: {
    backgroundColor: '#292932',
    borderColor: '#F17859',
  },
  loopGlyph: {
    color: '#A8A6B1',
    fontSize: 15,
    fontWeight: '700',
  },
  loopGlyphActive: {
    color: '#F17859',
  },
  loopOptionText: {
    color: '#A8A6B1',
    fontSize: 10,
    fontWeight: '600',
  },
  loopOptionTextActive: {
    color: '#F6F2EE',
  },
  playButton: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: '#F17859',
    alignItems: 'center',
    justifyContent: 'center',
  },
  playGlyph: {
    color: '#17151A',
    fontSize: 22,
    fontWeight: '700',
  },
  videoView: {
    width: '100%',
    aspectRatio: 16 / 9,
    borderRadius: 14,
    backgroundColor: '#08090B',
  },
  footer: {
    color: '#777782',
    fontSize: 11,
    textAlign: 'center',
    marginTop: 24,
  },
});
