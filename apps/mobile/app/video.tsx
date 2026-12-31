import Pressable from "@/components/ResponsivePressable";
import NaatCardMenu from "@/components/NaatCardMenu";
import { RelatedVideoRow } from "@/components/RelatedVideoRow";
import { features } from "@/config/features";
import { colors, shadows } from "@/constants/theme";
import { AudioMetadata, useAudioPlayer } from "@/contexts/AudioContext";
import { useTabBarVisibility } from "@/contexts/TabBarVisibilityContext.animated";
import { useTheme } from "@/contexts/ThemeContext";
import { useVideoPlayer } from "@/contexts/VideoContext";
import { useFavorites } from "@/hooks/useFavorites";
import { WEB_MAX_CONTENT_WIDTH } from "@/hooks/useResponsiveColumns";
import { useResponsiveLayout } from "@/hooks/useResponsiveLayout";
import { appwriteService } from "@/services/appwrite";
import { audioDownloadService } from "@/services/audioDownload";
import { storageService } from "@/services/storage";
import { userProfileService } from "@/services/userProfile";
import type { MenuAnchor, Naat } from "@/types";
import {
  dedupeRelatedNaats,
  rankRelatedNaats,
  rankSameNaats,
  tokenizeTitle,
} from "@/utils/relatedScoring";
import { showSuccessToast } from "@/utils/toast";
import { Ionicons, MaterialIcons } from "@expo/vector-icons";
import Slider from "@react-native-community/slider";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { LinearGradient } from "expo-linear-gradient";
import { useLocalSearchParams, useRouter } from "expo-router";
import * as NavigationBar from "expo-navigation-bar";
import * as ScreenOrientation from "expo-screen-orientation";
import React from "react";
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import YoutubePlayer from "react-native-youtube-iframe";

export default function VideoScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const params = useLocalSearchParams<{
    videoUrl: string;
    title?: string;
    channelName?: string;
    thumbnailUrl?: string;
    duration?: string;
    youtubeId?: string;
    audioId?: string;
    naatId?: string;
    isFallback?: string;
    returnTo?: string;
  }>();

  const returnTo =
    typeof params.returnTo === "string" && params.returnTo
      ? params.returnTo
      : "home";
  const returnRoute =
    returnTo === "best" ||
    returnTo === "favorites" ||
    returnTo === "history" ||
    returnTo === "downloads" ||
    returnTo === "library" ||
    returnTo === "live" ||
    returnTo === "profile"
      ? (`/${returnTo}` as
          | "/best"
          | "/favorites"
          | "/history"
          | "/downloads"
          | "/library"
          | "/live"
          | "/profile")
      : "/home";

  const [isFullscreen, setIsFullscreen] = React.useState(false);
  const [audioLoading, setAudioLoading] = React.useState(false);
  const systemBarsTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const hasStartedPlaybackRef = React.useRef(false);
  const autoplayTriggeredRef = React.useRef(false);
  const playerStateRef = React.useRef("unstarted");
  const videoPlayingRef = React.useRef(false);
  const isHandlingClose = React.useRef(false);

  // Get contexts
  const { loadAndPlay } = useAudioPlayer();
  const {
    loadVideo,
    clearVideo,
    setPlaying,
    setPosition: setContextPosition,
    setDuration: setContextDuration,
    handleVideoEnd,
    isRepeatEnabled,
    toggleRepeat,
    isAutoplayEnabled,
    toggleAutoplay,
    setAutoplayCallback,
  } = useVideoPlayer();
  const { showTabBar, hideTabBar } = useTabBarVisibility();
  const { resolvedTheme } = useTheme();
  const { isFavorite, toggleFavorite } = useFavorites();

  // Video mode is immersive: hide the tab bar while this screen is focused and
  // restore it on the way out.
  useFocusEffect(
    React.useCallback(() => {
      hideTabBar();
      const backSubscription = BackHandler.addEventListener(
        "hardwareBackPress",
        () => {
          isHandlingClose.current = true;
          router.replace(returnRoute);
          return true;
        },
      );
      return () => {
        backSubscription.remove();
        showTabBar();
      };
    }, [hideTabBar, returnRoute, router, showTabBar]),
  );

  // Local video playback state (for UI)
  const [videoPlaying, setVideoPlaying] = React.useState(false);
  const [relatedMenu, setRelatedMenu] = React.useState<{
    naat: Naat;
    anchor: MenuAnchor;
  } | null>(null);
  const queuedNextVideoRef = React.useRef<Naat | null>(null);
  const [queuedNextVideoId, setQueuedNextVideoId] = React.useState<
    string | null
  >(null);
  const [videoDuration, setVideoDuration] = React.useState(0);
  const [videoPosition, setVideoPosition] = React.useState(0);
  const playerRef = React.useRef<any>(null);

  // Desktop-web layout: constrain content width and keep the player at 16:9.
  const { isWeb, isDesktopWeb } = useResponsiveLayout();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  // Measured on layout; the fallback avoids a zero-height player on first paint.
  const [playerWidth, setPlayerWidth] = React.useState(0);
  const fallbackPlayerWidth = isDesktopWeb
    ? Math.max(windowWidth - 224 - 48 - 404, 320)
    : windowWidth;
  const playerHeight = Math.round(
    ((playerWidth > 0 ? playerWidth : fallbackPlayerWidth) * 9) / 16,
  );
  const searchSheetHeight = Math.max(0, windowHeight - playerHeight);

  // Parse params
  const videoUrl = params.videoUrl || "";
  const title = params.title;
  const channelName = params.channelName;
  const thumbnailUrl = params.thumbnailUrl;
  const dbDuration = Number(params.duration || 0);
  const propYoutubeId = params.youtubeId;
  const propAudioId = params.audioId;
  const propNaatId = params.naatId;
  const isFallback = params.isFallback === "true";

  // Extract YouTube video ID from URL
  const getYouTubeId = (url: string): string => {
    const regExp =
      /^.*((youtu.be\/)|(v\/)|(\/u\/\w\/)|(embed\/)|(watch\?))\??v?=?([^#&?]*).*/;
    const match = url.match(regExp);
    return match && match[7].length === 11 ? match[7] : "";
  };

  const videoId = getYouTubeId(videoUrl);
  const currentNaatIsFavorite = propNaatId ? isFavorite(propNaatId) : false;
  const initialPlayerParams = React.useMemo(
    () => ({
      controls: true,
      modestbranding: true,
      rel: false,
      preventFullScreen: false,
    }),
    [],
  );

  // Load video on mount, save video preference, and autoplay
  React.useEffect(() => {
    hasStartedPlaybackRef.current = false;
    autoplayTriggeredRef.current = false;
    playerStateRef.current = "unstarted";
    setVideoPosition(0);
    setVideoDuration(dbDuration);
    setContextPosition(0);
    setContextDuration(dbDuration);
    // Start playing immediately (autoplay)
    // Every newly opened video starts playing, even if the previous video
    // was paused.
    videoPlayingRef.current = true;
    setVideoPlaying(true);
    // Load video into context
    if (title && channelName && thumbnailUrl) {
      loadVideo({
        videoUrl,
        videoId: getYouTubeId(videoUrl),
        title,
        channelName,
        thumbnailUrl,
        youtubeId: propYoutubeId,
        audioId: propAudioId,
      });
    }

    // Only save video mode preference if this is NOT a fallback
    if (!isFallback) {
      storageService.savePlaybackMode("video").catch((error) => {
        console.error("Failed to save video mode preference:", error);
      });
    }

    // Cleanup on unmount
    return () => {
      clearVideo();
    };
  }, [
    channelName,
    clearVideo,
    isFallback,
    loadVideo,
    propAudioId,
    propYoutubeId,
    setContextDuration,
    setContextPosition,
    thumbnailUrl,
    title,
    dbDuration,
    videoUrl,
  ]);

  // Return to the screen that opened this media screen rather than defaulting
  // to the home tab.
  const returnToSource = React.useCallback(() => {
    isHandlingClose.current = true;
    router.replace(returnRoute);
  }, [returnRoute, router]);

  // The video route is presented from several tab screens. Keep the origin
  // explicit because the navigator's previous route can otherwise be the home
  // tab when the route is opened from a tab screen.
  React.useEffect(() => {
    const unsubscribe = navigation.addListener("beforeRemove", (event) => {
      if (isHandlingClose.current) return;
      event.preventDefault();
      returnToSource();
    });
    return unsubscribe;
  }, [navigation, returnToSource]);

  // Switch to audio mode - loads audio via AudioContext and returns to source
  const switchToAudio = async () => {
    if (!propAudioId) {
      Alert.alert("Audio Not Available", "No audio ID provided.", [
        { text: "OK" },
      ]);
      return;
    }

    try {
      setAudioLoading(true);

      // Check if audio is downloaded first
      let audioUrl: string;
      let isLocalFile = false;

      const downloaded = await audioDownloadService.isDownloaded(propAudioId);

      if (downloaded) {
        // Use local file
        audioUrl = audioDownloadService.getLocalPath(propAudioId);
        isLocalFile = true;
      } else {
        // Fetch from storage
        const response = await appwriteService.getAudioUrl(propAudioId);

        if (response.success && response.audioUrl) {
          audioUrl = response.audioUrl;
        } else {
          const errorMessage =
            response.error || "Audio not available for this naat.";
          Alert.alert("Audio Not Available", errorMessage, [{ text: "OK" }]);
          setAudioLoading(false);
          return;
        }
      }

      // Load audio via AudioContext
      const audioMetadata: AudioMetadata = {
        audioUrl,
        title: title || "Unknown Title",
        channelName: channelName || "Unknown Channel",
        thumbnailUrl: thumbnailUrl || "",
        isLocalFile,
        audioId: propAudioId,
        youtubeId: propYoutubeId,
        naatId: propNaatId,
      };

      await loadAndPlay(audioMetadata);

      // Save preference
      await storageService.savePlaybackMode("audio");
      setAudioLoading(false);

      // Navigate back - audio will continue playing via MiniPlayer
      returnToSource();
    } catch (err) {
      const error =
        err instanceof Error ? err : new Error("Failed to load audio");
      Alert.alert("Audio Error", error.message, [{ text: "OK" }]);
      setAudioLoading(false);
    }
  };

  // Handle fullscreen changes from the embedded player.
  const setSystemBarsVisible = React.useCallback(async (visible: boolean) => {
    if (Platform.OS !== "android") return;

    try {
      await NavigationBar.setBehaviorAsync(
        visible ? "inset-touch" : "overlay-swipe",
      );
      await NavigationBar.setVisibilityAsync(visible ? "visible" : "hidden");
      StatusBar.setHidden(!visible, "none");
    } catch (error) {
      console.error(
        "[VideoScreen] Failed to update system navigation bar:",
        error,
      );
    }
  }, []);

  const handleFullscreenChange = React.useCallback(
    async (isFullscreen: boolean) => {
      setIsFullscreen(isFullscreen);
      await setSystemBarsVisible(!isFullscreen);

      if (isWeb) {
        return;
      }

      if (isFullscreen) {
        await ScreenOrientation.lockAsync(
          ScreenOrientation.OrientationLock.LANDSCAPE,
        );
      } else {
        await ScreenOrientation.unlockAsync();
      }
    },
    [isWeb, setSystemBarsVisible],
  );

  // Keep the OS controls explicit in both modes. Android can otherwise retain
  // immersive navigation behavior after the fullscreen modal is dismissed.
  React.useEffect(() => {
    void setSystemBarsVisible(isFullscreen);

    if (Platform.OS !== "android" || !isFullscreen) {
      return () => {
        if (systemBarsTimerRef.current) {
          clearTimeout(systemBarsTimerRef.current);
          systemBarsTimerRef.current = null;
        }
        void setSystemBarsVisible(true);
      };
    }

    const subscription = NavigationBar.addVisibilityListener(
      ({ visibility }) => {
        if (systemBarsTimerRef.current) {
          clearTimeout(systemBarsTimerRef.current);
          systemBarsTimerRef.current = null;
        }

        if (visibility === "visible") {
          systemBarsTimerRef.current = setTimeout(() => {
            void setSystemBarsVisible(false);
            systemBarsTimerRef.current = null;
          }, 5000);
        }
      },
    );

    return () => {
      subscription.remove();
      if (systemBarsTimerRef.current) {
        clearTimeout(systemBarsTimerRef.current);
        systemBarsTimerRef.current = null;
      }
      void setSystemBarsVisible(true);
      if (isFullscreen && !isWeb) {
        ScreenOrientation.unlockAsync();
      }
    };
  }, [isFullscreen, isWeb, setSystemBarsVisible]);

  React.useEffect(() => {
    if (!isFullscreen) {
      void setSystemBarsVisible(true);
    }
  }, [isFullscreen, setSystemBarsVisible]);

  const openRelated = React.useCallback(
    (naat: Naat) => {
      void appwriteService.incrementAppView(naat.$id).catch(() => {});
      void storageService.addToWatchHistory(naat.$id).catch(() => {});
      void userProfileService.recordPlay(naat).catch(() => {});

      router.setParams({
        naatId: naat.$id,
        videoUrl:
          naat.videoUrl ||
          (naat.youtubeId
            ? `https://www.youtube.com/watch?v=${naat.youtubeId}`
            : ""),
        title: naat.title,
        channelName: naat.channelName,
        thumbnailUrl: naat.thumbnailUrl,
        duration: String(naat.duration),
        youtubeId: naat.youtubeId,
        audioId: naat.cutAudio || naat.audioId,
        isFallback: "false",
      });
    },
    [router],
  );

  // Handle video state changes
  const onStateChange = React.useCallback(
    (state: string) => {
      playerStateRef.current = state;
      // Clear loading state when video starts playing
      if (state === "playing") {
        hasStartedPlaybackRef.current = true;
        videoPlayingRef.current = true;
        setVideoPlaying(true);
        setPlaying(true);

        // Fallback: Get duration when video starts playing if not already set
        if (dbDuration === 0 && videoDuration === 0 && playerRef.current) {
          setTimeout(async () => {
            try {
              const duration = await playerRef.current.getDuration();
              console.log(
                "[VideoScreen] Video duration from playing state:",
                duration,
              );
              if (duration > 0) {
                setVideoDuration(duration);
                setContextDuration(duration);
              }
            } catch (error) {
              console.error(
                "[VideoScreen] Error getting duration from playing state:",
                error,
              );
            }
          }, 1000);
        }
      } else if (state === "paused") {
        // The web iframe can emit an initial "paused" event while it is
        // mounting, even when the screen was opened from an actively playing
        // video. Do not let that startup event cancel the play intent.
        if (isWeb && !hasStartedPlaybackRef.current && videoPlayingRef.current) {
          return;
        }
        videoPlayingRef.current = false;
        setVideoPlaying(false);
        setPlaying(false);
      } else if (state === "ended") {
        if (!hasStartedPlaybackRef.current) {
          return;
        }

        videoPlayingRef.current = false;
        setVideoPlaying(false);
        setPlaying(false);

        const queuedNextVideo = queuedNextVideoRef.current;
        if (queuedNextVideo) {
          queuedNextVideoRef.current = null;
          setQueuedNextVideoId(null);
          autoplayTriggeredRef.current = true;
          openRelated(queuedNextVideo);
        } else if (isRepeatEnabled && playerRef.current) {
          // Handle repeat manually
          console.log("[VideoScreen] Repeating video");
          // Seek to start and play again
          setTimeout(async () => {
            try {
              await playerRef.current.seekTo(0, true);
              videoPlayingRef.current = true;
              setVideoPlaying(true);
              setPlaying(true);
            } catch (error) {
              console.error("[VideoScreen] Error repeating video:", error);
            }
          }, 100); // Small delay to ensure video is ready
        } else {
          // Notify context that video ended (for autoplay)
          if (!autoplayTriggeredRef.current) {
            autoplayTriggeredRef.current = true;
            handleVideoEnd();
          }
        }
      }
    },
    [
      dbDuration,
      setPlaying,
      handleVideoEnd,
      isRepeatEnabled,
      isWeb,
      openRelated,
      videoDuration,
      setContextDuration,
    ],
  );

  const onPlayerReady = React.useCallback(() => {
    console.log("[VideoScreen] Video ready");
    // Re-apply the play intent after the web iframe becomes ready. The first
    // play prop may arrive before the iframe has installed its message handler.
    if (isWeb && videoPlayingRef.current) {
      // Force a false -> true transition so react-native-youtube-iframe sends
      // a fresh play command after its web iframe has finished initializing.
      setVideoPlaying(false);
      setTimeout(() => {
        if (videoPlayingRef.current) {
          setVideoPlaying(true);
        }
      }, 50);
    }
    if (dbDuration === 0 && playerRef.current) {
      setTimeout(async () => {
        try {
          const duration = await playerRef.current.getDuration();
          console.log("[VideoScreen] Video duration:", duration);
          setVideoDuration(duration);
          setContextDuration(duration);
        } catch (error) {
          console.error("[VideoScreen] Error getting duration:", error);
        }
      }, 500);
    }
  }, [dbDuration, isWeb, setContextDuration]);

  const onPlayerError = React.useCallback(() => {}, []);

  // Seek to position in video
  const seekToPosition = async (seconds: number) => {
    if (playerRef.current) {
      try {
        await playerRef.current.seekTo(seconds, true);
        setVideoPosition(seconds);
      } catch {
        // Ignore errors
      }
    }
  };

  const seekBy = (seconds: number) => {
    const nextPosition = Math.max(
      0,
      Math.min(
        videoDuration || Number.MAX_SAFE_INTEGER,
        videoPosition + seconds,
      ),
    );
    void seekToPosition(nextPosition);
  };

  const handleToggleAutoplay = React.useCallback(async () => {
    const nextValue = !isAutoplayEnabled;
    await toggleAutoplay();
    showSuccessToast(nextValue ? "Autoplay enabled" : "Autoplay disabled");
  }, [isAutoplayEnabled, toggleAutoplay]);

  // ── Related content ──────────────────────────────────────────────────────
  const [related, setRelated] = React.useState<Naat[]>([]);
  const [sameNaats, setSameNaats] = React.useState<Naat[]>([]);
  const [relatedTab, setRelatedTab] = React.useState<"related" | "same-naat">(
    "related",
  );
  const [relatedLoading, setRelatedLoading] = React.useState(
    features.showRelatedVideos,
  );
  const [relatedLoadingMore, setRelatedLoadingMore] = React.useState(false);
  const [relatedError, setRelatedError] = React.useState<string | null>(null);
  const [relatedHasMore, setRelatedHasMore] = React.useState(true);
  const [relatedRequestKey, setRelatedRequestKey] = React.useState(0);
  const [isRelatedHeaderCollapsed, setIsRelatedHeaderCollapsed] =
    React.useState(false);
  const [isSearchSheetOpen, setIsSearchSheetOpen] = React.useState(false);
  const relatedScrollRef = React.useRef<FlatList<Naat>>(null);
  const relatedOffsets = React.useRef({ popular: 0, latest: 0 });
  const relatedLoadingRef = React.useRef(false);
  const visibleRelated =
    relatedTab === "same-naat"
      ? sameNaats
      : dedupeRelatedNaats([...sameNaats.slice(0, 2), ...related]);

  // Update video position and advance autoplay shortly before the video ends.
  React.useEffect(() => {
    const interval = setInterval(async () => {
      const activePlayerRef = playerRef.current;
      if (activePlayerRef) {
        try {
          const currentTime = await activePlayerRef.getCurrentTime();
          setVideoPosition(currentTime);
          setContextPosition(currentTime);

          const queuedNextVideo = queuedNextVideoRef.current;
          if (
            (queuedNextVideo !== null ||
              (isAutoplayEnabled &&
                !isRepeatEnabled &&
                (sameNaats.length > 0 || related.length > 0))) &&
            playerStateRef.current === "playing" &&
            !autoplayTriggeredRef.current &&
            videoDuration > 2 &&
            currentTime >= videoDuration - 2
          ) {
            autoplayTriggeredRef.current = true;
            if (queuedNextVideo) {
              queuedNextVideoRef.current = null;
              setQueuedNextVideoId(null);
              openRelated(queuedNextVideo);
            } else {
              handleVideoEnd();
            }
          }

          if (dbDuration === 0 && videoDuration === 0) {
            try {
              const duration = await activePlayerRef.getDuration();
              if (duration > 0) {
                console.log(
                  "[VideoScreen] Video duration from interval:",
                  duration,
                );
                setVideoDuration(duration);
                setContextDuration(duration);
              }
            } catch (durationError) {
              // Ignore duration errors in interval
            }
          }
        } catch {
          // Ignore errors
        }
      }
    }, 500);

    return () => clearInterval(interval);
  }, [
    dbDuration,
    handleVideoEnd,
    isAutoplayEnabled,
    isRepeatEnabled,
    openRelated,
    related.length,
    sameNaats.length,
    setContextPosition,
    setContextDuration,
    videoDuration,
  ]);

  // Tapping a related video updates the route params; reset scroll so the
  // new video starts from the top.
  React.useEffect(() => {
    relatedScrollRef.current?.scrollToOffset({ offset: 0, animated: false });
  }, [propNaatId, videoUrl]);

  React.useEffect(() => {
    if (!features.showRelatedVideos) return;

    let cancelled = false;
    relatedOffsets.current = { popular: 0, latest: 0 };
    relatedLoadingRef.current = false;
    setRelated([]);
    setSameNaats([]);
    setRelatedTab("related");
    setRelatedLoading(true);
    setRelatedLoadingMore(false);
    setRelatedError(null);
    setRelatedHasMore(true);

    const loadRelated = async () => {
      try {
        // Tier 1: title/topic matches plus a small popular fallback. Later
        // pages deliberately broaden into popular/latest long-tail content.
        const searchTokens = tokenizeTitle(title ?? "")
          .sort((a, b) => b.length - a.length)
          .slice(0, 4);
        const [popular, ...searchResults] = await Promise.all([
          appwriteService.getNaats(12, 0, "popular"),
          ...searchTokens.map((token) => appwriteService.searchNaats(token)),
        ]);
        relatedOffsets.current.popular = popular.length;

        const [profile, watchTimestamps, historyIds] = await Promise.all([
          userProfileService.getProfile(),
          storageService.getWatchHistoryTimestamps(),
          storageService.getWatchHistory(),
        ]);

        if (cancelled) return;

        // Keep history context visible: three entries before and three after
        // the current item when it is in history; otherwise use the three
        // most recent history items.
        const currentHistoryIndex = propNaatId
          ? historyIds.indexOf(propNaatId)
          : -1;
        const nearbyHistoryIds =
          currentHistoryIndex >= 0
            ? historyIds
                .slice(
                  Math.max(0, currentHistoryIndex - 3),
                  Math.min(historyIds.length, currentHistoryIndex + 4),
                )
                .filter((id) => id !== propNaatId)
            : historyIds.slice(0, 3);
        const nearbyHistory = (
          await Promise.all(
            nearbyHistoryIds.map(async (id) => {
              try {
                return await appwriteService.getNaatById(id);
              } catch {
                return null;
              }
            }),
          )
        ).filter((naat): naat is Naat => naat !== null);

        const candidates = [...searchResults.flat(), ...popular];
        const sameNaatMatches = rankSameNaats({
          currentId: propNaatId,
          currentTitle: title ?? "",
          candidates,
          profile,
        });
        const ranked = rankRelatedNaats({
          currentId: propNaatId,
          currentTitle: title ?? "",
          candidates,
          profile,
          watchTimestamps,
          limit: 12,
          excludeSameNaat: true,
        });
        setRelated(dedupeRelatedNaats([...nearbyHistory, ...ranked]));
        setSameNaats(sameNaatMatches);
        setRelatedHasMore(popular.length > 0);
      } catch (error) {
        console.warn("[VideoScreen] Failed to load related naats:", error);
        if (!cancelled) {
          setRelated([]);
          setSameNaats([]);
          setRelatedError("Unable to load related naats.");
          setRelatedHasMore(false);
        }
      } finally {
        if (!cancelled) setRelatedLoading(false);
      }
    };

    void loadRelated();

    return () => {
      cancelled = true;
    };
  }, [propNaatId, relatedRequestKey, title]);

  const loadMoreRelated = React.useCallback(async () => {
    if (
      !features.showRelatedVideos ||
      relatedLoading ||
      relatedLoadingMore ||
      !relatedHasMore ||
      relatedLoadingRef.current
    ) {
      return;
    }

    relatedLoadingRef.current = true;
    setRelatedLoadingMore(true);
    setRelatedError(null);
    try {
      const { popular: popularOffset, latest: latestOffset } =
        relatedOffsets.current;
      const [popular, latest] = await Promise.all([
        appwriteService.getNaats(12, popularOffset, "popular"),
        appwriteService.getNaats(12, latestOffset, "latest"),
      ]);
      relatedOffsets.current.popular += popular.length;
      relatedOffsets.current.latest += latest.length;

      const [profile, watchTimestamps] = await Promise.all([
        userProfileService.getProfile(),
        storageService.getWatchHistoryTimestamps(),
      ]);
      const candidates = [...popular, ...latest];
      setSameNaats((current) =>
        rankSameNaats({
          currentId: propNaatId,
          currentTitle: title ?? "",
          candidates: [...current, ...candidates],
          profile,
        }),
      );
      const next = rankRelatedNaats({
        currentId: propNaatId,
        currentTitle: title ?? "",
        candidates,
        profile,
        watchTimestamps,
        limit: 12,
        excludeSameNaat: true,
      });
      setRelated((current) => dedupeRelatedNaats([...current, ...next]));
      setRelatedHasMore(popular.length > 0 || latest.length > 0);
    } catch (error) {
      console.warn("[VideoScreen] Failed to load more related naats:", error);
      setRelatedError("Unable to load more naats. Tap retry to try again.");
    } finally {
      relatedLoadingRef.current = false;
      setRelatedLoadingMore(false);
    }
  }, [propNaatId, relatedHasMore, relatedLoading, relatedLoadingMore, title]);

  const closeRelatedMenu = React.useCallback(() => {
    setRelatedMenu(null);
  }, []);

  const queueRelatedVideoNext = React.useCallback(
    (naat: Naat) => {
      if (playerStateRef.current === "ended") {
        queuedNextVideoRef.current = null;
        setQueuedNextVideoId(null);
        openRelated(naat);
        showSuccessToast("Playing now");
        return;
      }

      queuedNextVideoRef.current = naat;
      setQueuedNextVideoId(naat.$id);
      showSuccessToast("Will play next");
    },
    [openRelated],
  );

  const playRelatedAsAudio = React.useCallback(
    async (naat: Naat) => {
      const audioId = naat.cutAudio || naat.audioId;
      if (!audioId) {
        Alert.alert(
          "Audio Not Available",
          "No audio is available for this naat.",
        );
        return;
      }

      try {
        const downloaded = await audioDownloadService.isDownloaded(audioId);
        const audioUrl = downloaded
          ? audioDownloadService.getLocalPath(audioId)
          : (await appwriteService.getAudioUrl(audioId)).audioUrl;
        if (!audioUrl) {
          Alert.alert(
            "Audio Not Available",
            "Audio is not available for this naat.",
          );
          return;
        }

        await loadAndPlay({
          audioUrl,
          title: naat.title,
          channelName: naat.channelName,
          thumbnailUrl: naat.thumbnailUrl,
          isLocalFile: downloaded,
          audioId,
          youtubeId: naat.youtubeId,
          naatId: naat.$id,
        });
        await storageService.savePlaybackMode("audio");
        closeRelatedMenu();
        returnToSource();
      } catch (error) {
        console.error("[VideoScreen] Failed to play related audio:", error);
        Alert.alert("Audio Error", "Unable to play this audio right now.");
      }
    },
    [closeRelatedMenu, loadAndPlay, returnToSource],
  );

  // A queued video takes priority; otherwise autoplay uses the top related naat.
  React.useEffect(() => {
    const handleAutoplay = async () => {
      const queuedNextVideo = queuedNextVideoRef.current;
      const next = queuedNextVideo ?? sameNaats[0] ?? related[0];
      if (!next) return;
      if (queuedNextVideo) {
        queuedNextVideoRef.current = null;
        setQueuedNextVideoId(null);
      }
      openRelated(next);
    };

    setAutoplayCallback(handleAutoplay);
    return () => setAutoplayCallback(null);
  }, [openRelated, related, sameNaats, setAutoplayCallback]);

  // Player chrome (seek slider + audio switch). Pinned under the iframe on
  // desktop; on mobile it lives inside the scroll area so only the video stays.
  const videoControls = (
    <View
      className={isDesktopWeb ? "px-6 pb-8" : "pt-0 pb-4"}
      style={{ backgroundColor: colors.background.primary }}
    >
      {/* Progress Bar (hidden on web: YouTube iframe provides its own controls) */}
      {!isWeb && (
        <View className="mb-2">
          <Slider
            style={[
              {
                width: "100%",
                height: isDesktopWeb ? 40 : 36,
              },
              !isDesktopWeb && {
                marginTop: -2,
                marginBottom: -2,
              },
            ]}
            minimumValue={0}
            maximumValue={videoDuration}
            value={videoPosition}
            onSlidingComplete={seekToPosition}
            minimumTrackTintColor={colors.accent.secondaryAccent}
            maximumTrackTintColor={colors.border.primary}
            thumbTintColor={colors.accent.secondaryAccent}
          />

          {/* Skip controls */}
          <View className="flex-row items-center justify-center gap-2">
            <Pressable
              onPress={() => seekBy(-10)}
              className="items-center justify-center rounded-full"
              style={styles.seekButton}
              accessibilityLabel="Skip back 10 seconds"
              accessibilityRole="button"
            >
              <MaterialIcons
                name="replay-10"
                size={25}
                color={colors.text.primary}
              />
            </Pressable>
            <Pressable
              onPress={() => seekBy(30)}
              className="items-center justify-center rounded-full"
              style={styles.seekButton}
              accessibilityLabel="Skip forward 30 seconds"
              accessibilityRole="button"
            >
              <MaterialIcons
                name="forward-30"
                size={25}
                color={colors.text.primary}
              />
            </Pressable>
          </View>
        </View>
      )}
      {isWeb && (
        <View className="mb-4 flex-row items-center justify-center gap-2">
          <Pressable
            onPress={() => seekBy(-10)}
            className="items-center justify-center rounded-full"
            style={styles.seekButton}
            accessibilityLabel="Skip back 10 seconds"
            accessibilityRole="button"
          >
            <MaterialIcons
              name="replay-10"
              size={25}
              color={colors.text.primary}
            />
          </Pressable>
          <Pressable
            onPress={() => seekBy(30)}
            className="items-center justify-center rounded-full"
            style={styles.seekButton}
            accessibilityLabel="Skip forward 30 seconds"
            accessibilityRole="button"
          >
            <MaterialIcons
              name="forward-30"
              size={25}
              color={colors.text.primary}
            />
          </Pressable>
        </View>
      )}

      {/* Switch to audio mode button */}
      <View className="flex-row items-center justify-center gap-3">
        {propNaatId && (
          <Pressable
            onPress={() => void toggleFavorite(propNaatId)}
            className="items-center justify-center rounded-full p-2.5"
            style={{ backgroundColor: colors.background.tertiary }}
            accessibilityLabel={
              currentNaatIsFavorite
                ? "Remove video from favorites"
                : "Add video to favorites"
            }
            accessibilityRole="button"
          >
            <Ionicons
              name={currentNaatIsFavorite ? "heart" : "heart-outline"}
              size={19}
              color={
                currentNaatIsFavorite
                  ? colors.accent.error
                  : colors.text.primary
              }
            />
          </Pressable>
        )}
        <Pressable
          onPress={switchToAudio}
          disabled={audioLoading}
          className="flex-row items-center justify-center rounded-full px-5 py-2.5 active:opacity-80"
          style={[
            {
              backgroundColor: colors.accent.tabActive,
              ...shadows.accent,
            },
          ]}
          accessibilityLabel="Switch to audio mode"
          accessibilityRole="button"
        >
          {audioLoading ? (
            <>
              <ActivityIndicator size="small" color={colors.text.primary} />
              <Text
                className="ml-2 text-sm font-bold"
                style={{ color: colors.text.primary }}
              >
                Loading Audio...
              </Text>
            </>
          ) : (
            <>
              <Ionicons
                name="musical-notes"
                size={18}
                color={colors.text.primary}
              />
              <Text
                className="ml-2 text-sm font-bold"
                style={{ color: colors.text.primary }}
              >
                Switch to Audio Mode
              </Text>
            </>
          )}
        </Pressable>
      </View>
    </View>
  );

  return (
    <>
      <StatusBar
        hidden={isFullscreen}
        barStyle={resolvedTheme === "dark" ? "light-content" : "dark-content"}
        backgroundColor={colors.background.primary}
      />

      <SafeAreaView
        edges={["bottom", "top"]}
        className="flex-1"
        style={{ backgroundColor: colors.background.primary }}
      >
        <LinearGradient
          pointerEvents="none"
          colors={colors.overlay.screenGradient}
          locations={[0, 0.18, 0.58, 1]}
          start={{ x: 0.5, y: 0 }}
          end={{ x: 0.5, y: 1 }}
          style={StyleSheet.absoluteFill}
        />

        {/* The player itself never scrolls; only the content below/beside it. */}
        <View style={isDesktopWeb ? styles.desktopLayout : styles.mobileLayout}>
          <View
            className="overflow-hidden"
            style={[
              shadows.lg,
              { backgroundColor: colors.background.secondary },
              isDesktopWeb
                ? styles.desktopPlayerColumn
                : styles.mobilePlayerColumn,
            ]}
            onLayout={(e) => {
              setPlayerWidth(e.nativeEvent.layout.width);
            }}
          >
            {/* Video Player */}
            <View className="bg-black">
              <View className="relative" style={{ height: playerHeight }}>
                <YoutubePlayer
                  key={isWeb ? videoId : undefined}
                  ref={playerRef}
                  height={playerHeight}
                  videoId={videoId}
                  play={videoPlaying}
                  onReady={onPlayerReady}
                  onChangeState={onStateChange}
                  onFullScreenChange={handleFullscreenChange}
                  onError={onPlayerError}
                  initialPlayerParams={initialPlayerParams}
                />
              </View>

              {isDesktopWeb && videoControls}
            </View>
          </View>

          {/* Related content scrolls independently of the player. */}
          <FlatList
            ref={relatedScrollRef}
            data={features.showRelatedVideos ? visibleRelated : []}
            keyExtractor={(naat) => naat.$id}
            renderItem={({ item }) => (
              <RelatedVideoRow
                naat={item}
                isQueuedNext={queuedNextVideoId === item.$id}
                onPress={() => openRelated(item)}
                onMenuPress={(anchor) => setRelatedMenu({ naat: item, anchor })}
              />
            )}
            style={
              isDesktopWeb
                ? styles.desktopRelatedScroll
                : styles.mobileRelatedScroll
            }
            contentContainerStyle={
              isDesktopWeb ? styles.desktopRelated : styles.mobileRelated
            }
            showsVerticalScrollIndicator={false}
            onEndReached={loadMoreRelated}
            onEndReachedThreshold={0.7}
            stickyHeaderIndices={[0]}
            ListHeaderComponent={
              <View style={{ backgroundColor: colors.background.primary }}>
                {/* Player chrome and related controls stay fixed; only rows scroll. */}
                {!isDesktopWeb && !isRelatedHeaderCollapsed && videoControls}
                <View style={styles.relatedHeader}>
                  <Pressable
                    onPress={() => setIsSearchSheetOpen(true)}
                    accessibilityRole="button"
                    accessibilityLabel="Search videos"
                    style={styles.videoSearchButton}
                  >
                    <Ionicons
                      name="search"
                      size={19}
                      color={colors.text.secondary}
                    />
                    <Text
                      style={[
                        styles.headerControlLabel,
                        { color: colors.text.secondary },
                      ]}
                    >
                      Search
                    </Text>
                  </Pressable>
                  {features.showRelatedVideos && (
                    <>
                      {!isRelatedHeaderCollapsed && (
                        <View style={styles.autoplayControl}>
                          <Text
                            style={[
                              styles.headerControlLabel,
                              { color: colors.text.secondary },
                            ]}
                          >
                            Autoplay
                          </Text>
                          <Pressable
                            onPress={() => void handleToggleAutoplay()}
                            accessibilityRole="switch"
                            accessibilityState={{ checked: isAutoplayEnabled }}
                            accessibilityLabel={
                              isAutoplayEnabled
                                ? "Disable autoplay"
                                : "Enable autoplay"
                            }
                            style={[
                              styles.autoplaySwitch,
                              {
                                backgroundColor: isAutoplayEnabled
                                  ? colors.accent.primary + "22"
                                  : colors.background.tertiary,
                              },
                            ]}
                          >
                            <View
                              style={[
                                styles.autoplaySwitchThumb,
                                {
                                  backgroundColor: isAutoplayEnabled
                                    ? colors.accent.primary
                                    : colors.text.tertiary,
                                  alignSelf: isAutoplayEnabled
                                    ? "flex-end"
                                    : "flex-start",
                                },
                              ]}
                            />
                          </Pressable>
                        </View>
                      )}
                      <Pressable
                        onPress={() =>
                          setIsRelatedHeaderCollapsed((collapsed) => !collapsed)
                        }
                        accessibilityRole="button"
                        accessibilityLabel={
                          isRelatedHeaderCollapsed
                            ? "Expand video controls and tabs"
                            : "Collapse video controls and tabs"
                        }
                        style={styles.relatedCollapseButton}
                      >
                        <Ionicons
                          name={
                            isRelatedHeaderCollapsed
                              ? "chevron-down"
                              : "chevron-up"
                          }
                          size={18}
                          color={colors.text.secondary}
                        />
                      </Pressable>
                    </>
                  )}
                </View>
                {features.showRelatedVideos && (
                  <View style={styles.relatedTabs}>
                    {(
                      [
                        { key: "related", label: "For you" },
                        {
                          key: "same-naat",
                          label: `Same naat${sameNaats.length ? ` (${sameNaats.length})` : ""}`,
                        },
                      ] as const
                    ).map((tab) => {
                      const isSelected = relatedTab === tab.key;
                      return (
                        <Pressable
                          key={tab.key}
                          onPress={() => {
                            setRelatedTab(tab.key);
                            relatedScrollRef.current?.scrollToOffset({
                              offset: 0,
                              animated: false,
                            });
                          }}
                          accessibilityRole="button"
                          accessibilityState={{ selected: isSelected }}
                          style={[
                            styles.relatedTab,
                            {
                              backgroundColor: isSelected
                                ? colors.text.primary
                                : colors.background.tertiary,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.relatedTabText,
                              {
                                color: isSelected
                                  ? colors.background.primary
                                  : colors.text.primary,
                              },
                            ]}
                          >
                            {tab.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                )}
                {!isRelatedHeaderCollapsed && relatedLoading && (
                  <ActivityIndicator
                    style={{ marginTop: 16 }}
                    color={colors.accent.primary}
                  />
                )}
                {!isRelatedHeaderCollapsed &&
                  !relatedLoading &&
                  visibleRelated.length === 0 && (
                    <>
                      <Text
                        style={[
                          styles.relatedEmpty,
                          { color: colors.text.tertiary },
                        ]}
                      >
                        {relatedError ||
                          (relatedTab === "same-naat"
                            ? "No same-naat matches found."
                            : "No related naats found.")}
                      </Text>
                      {relatedError && (
                        <Pressable
                          onPress={() => setRelatedRequestKey((key) => key + 1)}
                          style={styles.relatedRetry}
                        >
                          <Text style={{ color: colors.accent.primary }}>
                            Retry loading
                          </Text>
                        </Pressable>
                      )}
                    </>
                  )}
              </View>
            }
            ListFooterComponent={
              relatedLoadingMore ? (
                <ActivityIndicator
                  style={{ marginVertical: 16 }}
                  color={colors.accent.primary}
                />
              ) : relatedError && visibleRelated.length > 0 ? (
                <Pressable
                  onPress={loadMoreRelated}
                  style={styles.relatedRetry}
                >
                  <Text style={{ color: colors.accent.primary }}>
                    Retry loading
                  </Text>
                </Pressable>
              ) : !relatedLoading &&
                relatedTab === "same-naat" &&
                relatedHasMore &&
                sameNaats.length === 0 ? (
                <Pressable
                  onPress={loadMoreRelated}
                  style={styles.relatedRetry}
                >
                  <Text style={{ color: colors.accent.primary }}>
                    Search more videos
                  </Text>
                </Pressable>
              ) : !relatedLoading &&
                !relatedHasMore &&
                visibleRelated.length > 0 ? (
                <Text
                  style={[styles.relatedEnd, { color: colors.text.tertiary }]}
                >
                  {relatedTab === "same-naat"
                    ? "You've reached the end of same-naat matches."
                    : "You've reached the end of related naats."}
                </Text>
              ) : null
            }
          />
        </View>
      </SafeAreaView>

      <VideoSearchSheet
        visible={isSearchSheetOpen}
        height={searchSheetHeight}
        onClose={() => setIsSearchSheetOpen(false)}
        onSelect={(naat) => {
          setIsSearchSheetOpen(false);
          openRelated(naat);
        }}
      />

      <NaatCardMenu
        visible={relatedMenu !== null}
        anchor={relatedMenu?.anchor ?? null}
        selectedNaat={relatedMenu?.naat ?? null}
        savedPlaybackMode="video"
        compact
        showAlternatePlay
        onClose={closeRelatedMenu}
        isFavorite={relatedMenu ? isFavorite(relatedMenu.naat.$id) : false}
        onToggleFavorite={() => {
          if (relatedMenu) {
            void toggleFavorite(relatedMenu.naat.$id);
          }
          closeRelatedMenu();
        }}
        onAlternatePlay={() => {
          if (relatedMenu) void playRelatedAsAudio(relatedMenu.naat);
        }}
        onPlayNext={(naat) => queueRelatedVideoNext(naat)}
      />
    </>
  );
}

function VideoSearchSheet({
  visible,
  height,
  onClose,
  onSelect,
}: {
  visible: boolean;
  height: number;
  onClose: () => void;
  onSelect: (naat: Naat) => void;
}) {
  const { isDesktopWeb } = useResponsiveLayout();
  const [query, setQuery] = React.useState("");
  const [results, setResults] = React.useState<Naat[]>([]);
  const [isLoading, setIsLoading] = React.useState(false);
  const inputRef = React.useRef<TextInput>(null);

  React.useEffect(() => {
    if (!visible) {
      setQuery("");
      setResults([]);
      return;
    }

    const focusTimer = setTimeout(() => inputRef.current?.focus(), 150);
    return () => clearTimeout(focusTimer);
  }, [visible]);

  React.useEffect(() => {
    const trimmedQuery = query.trim();
    if (!visible || !trimmedQuery) {
      setResults([]);
      setIsLoading(false);
      return;
    }

    let cancelled = false;
    setIsLoading(true);
    const searchTimer = setTimeout(async () => {
      try {
        const searchResults = await appwriteService.searchNaats(trimmedQuery);
        if (!cancelled) setResults(searchResults);
      } catch (error) {
        console.warn("[VideoSearchSheet] Search failed:", error);
        if (!cancelled) setResults([]);
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    }, 250);

    return () => {
      cancelled = true;
      clearTimeout(searchTimer);
    };
  }, [query, visible]);

  const searchContent = (
    <>
      <View style={styles.videoSearchSheetHeader}>
        <Pressable
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close video search"
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        >
          <Ionicons
            name={isDesktopWeb ? "close" : "chevron-down"}
            size={24}
            color={colors.text.primary}
          />
        </Pressable>
        <Text
          style={[styles.videoSearchSheetTitle, { color: colors.text.primary }]}
        >
          Search
        </Text>
      </View>

      <View
        style={[
          styles.videoSearchInput,
          {
            backgroundColor: colors.background.secondary,
            borderColor: colors.border.secondary,
          },
        ]}
      >
        <Ionicons name="search" size={19} color={colors.text.secondary} />
        <TextInput
          ref={inputRef}
          value={query}
          onChangeText={setQuery}
          placeholder="Search naats..."
          placeholderTextColor={colors.text.secondary}
          returnKeyType="search"
          autoCapitalize="none"
          autoCorrect={false}
          style={[styles.videoSearchTextInput, { color: colors.text.primary }]}
          accessibilityLabel="Search naats"
        />
        {query.length > 0 && (
          <Pressable
            onPress={() => setQuery("")}
            accessibilityRole="button"
            accessibilityLabel="Clear search"
          >
            <Ionicons
              name="close-circle"
              size={19}
              color={colors.text.secondary}
            />
          </Pressable>
        )}
      </View>

      {isLoading ? (
        <ActivityIndicator
          style={{ marginTop: 24 }}
          color={colors.accent.primary}
        />
      ) : query.trim() && results.length === 0 ? (
        <Text style={[styles.videoSearchEmpty, { color: colors.text.tertiary }]}>
          No naats found.
        </Text>
      ) : (
        <FlatList
          data={results}
          keyExtractor={(naat) => naat.$id}
          renderItem={({ item }) => (
            <RelatedVideoRow naat={item} onPress={() => onSelect(item)} />
          )}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.videoSearchResults}
        />
      )}
    </>
  );

  // On web, open search as an absolute right-hand sheet over related content.
  if (isDesktopWeb) {
    return (
      <Modal
        visible={visible}
        transparent
        animationType="none"
        onRequestClose={onClose}
      >
        <View style={styles.videoSearchOverlay}>
          <Pressable
            style={styles.webSearchBackdrop}
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="Close video search"
          />
          <View
            style={[
              styles.webSearchSidebar,
              {
                backgroundColor: colors.background.primary,
                borderLeftColor: colors.border.secondary,
              },
            ]}
          >
            {searchContent}
          </View>
        </View>
      </Modal>
    );
  }

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <KeyboardAvoidingView
        style={styles.videoSearchModal}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <View
          style={[
            styles.videoSearchSheet,
            {
              height,
              backgroundColor: colors.background.primary,
            },
          ]}
        >
          {searchContent}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  // Desktop web: fixed player column + independently scrolling related rail.
  desktopLayout: {
    flex: 1,
    flexDirection: "row",
    width: "100%",
    maxWidth: WEB_MAX_CONTENT_WIDTH,
    alignSelf: "center",
    paddingHorizontal: 24,
    paddingTop: 16,
    paddingBottom: 24,
    gap: 24,
  },
  desktopPlayerColumn: {
    flex: 1,
    minWidth: 0,
    alignSelf: "flex-start",
  },
  desktopRelatedScroll: {
    // FlatList's base style sets flexGrow: 1, so pin the width explicitly.
    flexGrow: 0,
    flexShrink: 0,
    width: 380,
  },
  desktopRelated: {
    paddingTop: 4,
    paddingBottom: 24,
  },
  // Mobile: fixed player at the top, related list scrolls underneath it.
  mobileLayout: {
    flex: 1,
  },
  mobilePlayerColumn: {
    flexShrink: 0,
  },
  mobileRelatedScroll: {
    flex: 1,
  },
  mobileRelated: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 24,
  },
  relatedHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 12,
  },
  videoSearchButton: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "center",
    padding: 4,
  },
  headerControlLabel: {
    fontSize: 12,
    fontWeight: "600",
    marginLeft: 5,
  },
  autoplayControl: {
    alignItems: "center",
    flexDirection: "row",
    marginLeft: 8,
  },
  seekButton: {
    width: 36,
    height: 36,
    alignItems: "center",
    justifyContent: "center",
  },
  relatedCollapseButton: {
    alignItems: "center",
    justifyContent: "center",
    marginLeft: 8,
    padding: 4,
  },
  videoSearchOverlay: {
    flex: 1,
    position: "fixed",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    flexDirection: "row",
    justifyContent: "flex-end",
    zIndex: 2000,
  },
  webSearchBackdrop: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: "rgba(0, 0, 0, 0.55)",
  },
  webSearchSidebar: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    width: 420,
    maxWidth: "100%",
    borderLeftWidth: 1,
    overflow: "hidden",
    zIndex: 1,
    shadowColor: "#000",
    shadowOffset: { width: -4, height: 0 },
    shadowOpacity: 0.25,
    shadowRadius: 12,
  },
  videoSearchModal: {
    flex: 1,
    justifyContent: "flex-end",
  },
  videoSearchSheet: {
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    overflow: "hidden",
  },
  videoSearchSheetHeader: {
    alignItems: "center",
    flexDirection: "row",
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 6,
  },
  videoSearchSheetTitle: {
    fontSize: 16,
    fontWeight: "700",
    marginLeft: 10,
  },
  videoSearchInput: {
    alignItems: "center",
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: "row",
    marginHorizontal: 16,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  videoSearchTextInput: {
    flex: 1,
    fontSize: 16,
    marginLeft: 10,
    paddingVertical: 0,
  },
  videoSearchResults: {
    padding: 16,
  },
  videoSearchEmpty: {
    fontSize: 14,
    padding: 24,
    textAlign: "center",
  },
  relatedTitle: {
    fontSize: 16,
    fontWeight: "700",
  },
  relatedTabs: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 8,
    marginBottom: 12,
  },
  relatedTab: {
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 7,
    minHeight: 32,
  },
  relatedTabText: {
    fontSize: 13,
    fontWeight: "600",
    textAlign: "center",
  },
  autoplayToggle: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
  },
  autoplaySwitch: {
    justifyContent: "center",
    width: 42,
    height: 24,
    padding: 3,
    borderRadius: 999,
  },
  autoplaySwitchThumb: {
    width: 18,
    height: 18,
    borderRadius: 999,
  },
  autoplayText: {
    fontSize: 12,
    fontWeight: "600",
  },
  relatedEmpty: {
    fontSize: 13,
    paddingVertical: 8,
  },
  relatedRetry: {
    alignItems: "center",
    paddingVertical: 14,
  },
  relatedEnd: {
    fontSize: 12,
    textAlign: "center",
    paddingVertical: 16,
  },
});
