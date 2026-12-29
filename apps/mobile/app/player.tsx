import FullPlayerModal from "@/components/FullPlayerModal";
import { layout } from "@/constants/theme";
import { useHeaderVisibility } from "@/contexts/HeaderVisibilityContext.animated";
import { useFavorites } from "@/hooks/useFavorites";
import { useTabBarVisibility } from "@/contexts/TabBarVisibilityContext.animated";
import { useAudioPlayer } from "@/hooks/useAudioPlayer";
import { useResponsiveLayout } from "@/hooks/useResponsiveLayout";
import { storageService } from "@/services/storage";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { useGlobalSearchParams, useRouter } from "expo-router";
import React, { useCallback, useEffect, useRef } from "react";
import { BackHandler, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

const PLAYER_HEADER_OFFSET = 84;
type ReturnRoute =
  | "/home"
  | "/best"
  | "/favorites"
  | "/history"
  | "/downloads"
  | "/library"
  | "/live"
  | "/profile";

const getReturnRoute = (source?: string): ReturnRoute =>
  source && [
    "home",
    "best",
    "favorites",
    "history",
    "downloads",
    "library",
    "live",
    "profile",
  ].includes(source)
    ? (`/${source}` as ReturnRoute)
    : "/home";

export default function PlayerScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const { source } = useGlobalSearchParams<{ source: string }>();
  const insets = useSafeAreaInsets();
  const { isDesktopWeb } = useResponsiveLayout();
  // On desktop web there is a sidebar but no bottom tab bar, so no bottom
  // inset is needed. On mobile (native or phone browser) the tab bar sits
  // at the bottom.
  const playerBottomInset = isDesktopWeb ? 0 : layout.tabBarHeight;
  const { currentAudio, stop } = useAudioPlayer();
  const { isFavorite, toggleFavorite } = useFavorites();
  const { showTabBar } = useTabBarVisibility();
  const { showHeader } = useHeaderVisibility();
  const isHandlingClose = useRef(false);

  useFocusEffect(
    useCallback(() => {
      showTabBar();
      showHeader();
      const backSubscription = BackHandler.addEventListener(
        "hardwareBackPress",
        () => {
          isHandlingClose.current = true;
          router.replace(getReturnRoute(source));
          return true;
        },
      );
      return () => backSubscription.remove();
    }, [router, showHeader, showTabBar, source]),
  );

  useEffect(() => {
    const unsubscribe = navigation.addListener("beforeRemove", (e) => {
      if (isHandlingClose.current) return;
      e.preventDefault();
       const target = getReturnRoute(source);
       router.replace(target);
    });
    return unsubscribe;
  }, [navigation, router, source]);

  useEffect(() => {
    if (!currentAudio && !isHandlingClose.current) {
      isHandlingClose.current = true;
       const target = getReturnRoute(source);
       router.replace(target);
    }
  }, [currentAudio, router, source]);

  const handleSwitchToVideo = useCallback(async () => {
    if (!currentAudio?.youtubeId) {
      return;
    }

    const videoData = {
      videoUrl: `https://www.youtube.com/watch?v=${currentAudio.youtubeId}`,
      title: currentAudio.title,
      channelName: currentAudio.channelName,
      thumbnailUrl: currentAudio.thumbnailUrl,
      youtubeId: currentAudio.youtubeId,
      audioId: currentAudio.audioId,
      naatId: currentAudio.naatId,
    };

    await storageService.savePlaybackMode("video").catch(() => {});
    isHandlingClose.current = true;
    await stop();

    router.replace({
      pathname: "/video",
      params: {
        videoUrl: videoData.videoUrl,
        title: videoData.title,
        channelName: videoData.channelName,
        thumbnailUrl: videoData.thumbnailUrl,
        youtubeId: videoData.youtubeId,
        audioId: videoData.audioId,
        naatId: videoData.naatId,
        returnTo: source || "home",
        isFallback: "false",
      },
    });
  }, [currentAudio, router, source, stop]);

  if (!currentAudio) {
    return <View style={{ flex: 1 }} />;
  }

  return (
    <FullPlayerModal
      onBack={() => router.back()}
      naatId={currentAudio.naatId}
      isFavorite={currentAudio.naatId ? isFavorite(currentAudio.naatId) : false}
      onFavoritePress={
        currentAudio.naatId
          ? () => void toggleFavorite(currentAudio.naatId!)
          : undefined
      }
      onSwitchToVideo={handleSwitchToVideo}
      topInset={PLAYER_HEADER_OFFSET}
      bottomInset={playerBottomInset + insets.bottom}
    />
  );
}
