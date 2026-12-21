import { StatusBar } from 'expo-status-bar';
import { setAudioModeAsync, useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import * as DocumentPicker from 'expo-document-picker';
import { VideoView, useVideoPlayer } from 'expo-video';
import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

type MediaKind = 'audio' | 'video';
type MediaFile = {
  uri: string;
  name: string;
  kind: MediaKind;
  size?: number;
};
type Filter = 'all' | MediaKind;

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

export default function App() {
  const [mediaFiles, setMediaFiles] = useState<MediaFile[]>([]);
  const [selectedUri, setSelectedUri] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [progressWidth, setProgressWidth] = useState(0);
  const player = useAudioPlayer(null);
  const audioStatus = useAudioPlayerStatus(player);
  const videoPlayer = useVideoPlayer(null);

  useEffect(() => {
    let active = true;
    void setAudioModeAsync({
      playsInSilentMode: true,
      shouldPlayInBackground: true,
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

  const selectedMedia = mediaFiles.find((item) => item.uri === selectedUri) ?? null;
  const visibleMedia = useMemo(
    () => mediaFiles.filter((item) => filter === 'all' || item.kind === filter),
    [filter, mediaFiles],
  );
  const progress = audioStatus.duration
    ? Math.min(audioStatus.currentTime / audioStatus.duration, 1)
    : 0;

  const playMedia = (item: MediaFile) => {
    setSelectedUri(item.uri);
    if (item.kind === 'audio') {
      videoPlayer.pause();
      player.replace(item.uri);
      player.play();
    } else {
      player.pause();
      videoPlayer.replace(item.uri);
      videoPlayer.play();
    }
  };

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
          <Text style={styles.eyebrow}>VOTRE MUSIQUE, VOTRE MOMENT</Text>
          <Text style={styles.title}>Tout à portée{'\n'}de lecture.</Text>
          <Text style={styles.subtitle}>Écoutez vos MP3 et regardez vos vidéos MP4.</Text>
        </View>

        <Pressable
          accessibilityRole="button"
          onPress={importMedia}
          style={({ pressed }) => [styles.importButton, pressed && styles.pressed]}
        >
          <Text style={styles.importIcon}>＋</Text>
          <Text style={styles.importText}>Importer des fichiers</Text>
        </Pressable>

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
                  <View style={[styles.trackArtwork, item.kind === 'video' && styles.videoArtwork]}>
                    <Text style={styles.trackArtworkText}>{item.kind === 'audio' ? '♫' : '▶'}</Text>
                  </View>
                  <View style={styles.trackInfo}>
                    <Text numberOfLines={1} style={styles.trackName}>{item.name}</Text>
                    <Text style={styles.trackMeta}>
                      {item.kind === 'audio' ? 'AUDIO · MP3' : 'VIDÉO · MP4'}
                      {item.size ? ` · ${(item.size / (1024 * 1024)).toFixed(1)} Mo` : ''}
                    </Text>
                  </View>
                  <Text style={styles.trackIndex}>{isSelected && audioStatus.playing ? '♫' : `0${index + 1}`}</Text>
                </Pressable>
              );
            })}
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
                <View style={styles.nowPlayingArtwork}>
                  <Text style={styles.nowPlayingGlyph}>♫</Text>
                </View>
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
    backgroundColor: '#11131A',
  },
  content: {
    paddingTop: 18,
    paddingHorizontal: 22,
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
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 12,
    backgroundColor: '#1C1D25',
  },
  localBadgeDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#8DD6A8',
  },
  localBadgeText: {
    color: '#A8A6B1',
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1.6,
  },
  intro: {
    marginTop: 45,
    marginBottom: 25,
  },
  eyebrow: {
    color: '#F17859',
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.8,
    marginBottom: 12,
  },
  title: {
    color: '#F6F2EE',
    fontSize: 39,
    fontWeight: '700',
    lineHeight: 43,
    letterSpacing: -1.5,
  },
  subtitle: {
    color: '#A8A6B1',
    fontSize: 14,
    marginTop: 12,
  },
  importButton: {
    backgroundColor: '#F17859',
    minHeight: 54,
    borderRadius: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 9,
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
  pressed: {
    opacity: 0.78,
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
  },
  videoArtwork: {
    backgroundColor: '#26333A',
  },
  trackArtworkText: {
    color: '#F17859',
    fontSize: 21,
    fontWeight: '700',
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
  playerCard: {
    marginTop: 29,
    padding: 18,
    borderRadius: 23,
    backgroundColor: '#1C1D25',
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
  nowPlayingArtwork: {
    alignSelf: 'center',
    width: 174,
    height: 174,
    borderRadius: 25,
    backgroundColor: '#45343B',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 18,
  },
  nowPlayingGlyph: {
    color: '#F17859',
    fontSize: 74,
    fontWeight: '700',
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
    gap: 28,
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
