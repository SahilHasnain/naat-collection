import { colors } from "@/constants/theme";
import { features } from "@/config/features";
import { Ionicons } from "@expo/vector-icons";
import type { Channel, DurationOption } from "@naat-collection/shared";
import React from "react";
import { ScrollView, Text, View } from "react-native";
import Pressable from "./ResponsivePressable";

const durationFilters: {
  value: DurationOption;
  label: string;
  iconName: keyof typeof Ionicons.glyphMap;
}[] = [
  { value: "all", label: "All", iconName: "infinite" },
  { value: "short", label: "< 5 min", iconName: "flash" },
  { value: "medium", label: "5-15 min", iconName: "hourglass" },
  { value: "long", label: "> 15 min", iconName: "film" },
];

interface SearchFilterBarProps {
  channels: Channel[];
  selectedSort: "latest" | "popular";
  onSortChange: (sort: "latest" | "popular") => void;
  selectedChannelId: string | null;
  onChannelChange: (channelId: string | null) => void;
  selectedDuration: DurationOption;
  onDurationChange: (duration: DurationOption) => void;
  pureOnly?: boolean;
  onPureOnlyChange?: (value: boolean) => void;
  teenageOnly?: boolean;
  onTeenageOnlyChange?: (value: boolean) => void;
}

export function SearchFilterBar({
  channels,
  selectedSort,
  onSortChange,
  selectedChannelId,
  onChannelChange,
  selectedDuration,
  onDurationChange,
  pureOnly = false,
  onPureOnlyChange,
  teenageOnly = false,
  onTeenageOnlyChange,
}: SearchFilterBarProps) {
  return (
    <View style={{ backgroundColor: colors.background.primary }}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingVertical: 8,
        }}
      >
        <Pressable
          onPress={() => onSortChange("latest")}
          className="mr-2 flex-row items-center rounded-full px-3 py-1.5"
          style={{
            backgroundColor:
              selectedSort === "latest"
                ? colors.accent.secondary
                : colors.background.tertiary,
          }}
        >
          <Ionicons
            name="time"
            size={14}
            color={
              selectedSort === "latest"
                ? colors.text.primary
                : colors.text.secondary
            }
          />
          <Text
            className="ml-1.5 text-xs font-medium"
            style={{
              color:
                selectedSort === "latest"
                  ? colors.text.primary
                  : colors.text.secondary,
            }}
          >
            Latest
          </Text>
        </Pressable>
        <Pressable
          onPress={() => onSortChange("popular")}
          className="mr-2 flex-row items-center rounded-full px-3 py-1.5"
          style={{
            backgroundColor:
              selectedSort === "popular"
                ? colors.accent.secondary
                : colors.background.tertiary,
          }}
        >
          <Ionicons
            name="flame"
            size={14}
            color={
              selectedSort === "popular"
                ? colors.text.primary
                : colors.text.secondary
            }
          />
          <Text
            className="ml-1.5 text-xs font-medium"
            style={{
              color:
                selectedSort === "popular"
                  ? colors.text.primary
                  : colors.text.secondary,
            }}
          >
            Popular
          </Text>
        </Pressable>

        {features.showPureFilter && (
          <Pressable
            onPress={() => onPureOnlyChange?.(!pureOnly)}
            className="mr-2 flex-row items-center rounded-full px-3 py-1.5"
            style={{
              backgroundColor: pureOnly
                ? colors.accent.primary
                : colors.background.tertiary,
            }}
          >
            <Ionicons
              name="cut-outline"
              size={14}
              color={pureOnly ? colors.text.inverse : colors.text.secondary}
            />
            <Text
              className="ml-1.5 text-xs font-medium"
              style={{ color: pureOnly ? colors.text.inverse : colors.text.secondary }}
            >
              Pure
            </Text>
          </Pressable>
        )}

        {features.showTeenageFilter && (
          <Pressable
            onPress={() => onTeenageOnlyChange?.(!teenageOnly)}
            className="mr-2 flex-row items-center rounded-full px-3 py-1.5"
            style={{
              backgroundColor: teenageOnly
                ? colors.accent.primary
                : colors.background.tertiary,
            }}
          >
            <Ionicons
              name="mic-outline"
              size={14}
              color={teenageOnly ? colors.text.inverse : colors.text.secondary}
            />
            <Text
              className="ml-1.5 text-xs font-medium"
              style={{ color: teenageOnly ? colors.text.inverse : colors.text.secondary }}
            >
              Teenage
            </Text>
          </Pressable>
        )}

        {(features.showPureFilter || features.showTeenageFilter) && (
          <View
            style={{
              width: 1,
              backgroundColor: colors.background.tertiary,
              marginHorizontal: 6,
            }}
          />
        )}

        {/* Channel Chips */}
        <Pressable
          onPress={() => onChannelChange(null)}
          className="mr-2 px-3 py-1.5 rounded-full flex-row items-center"
          style={{
            backgroundColor:
              selectedChannelId === null
                ? colors.accent.secondary
                : colors.background.tertiary,
          }}
        >
          <Ionicons
            name="globe"
            size={14}
            color={selectedChannelId === null ? colors.text.primary : colors.text.secondary}
          />
          <Text
            className={`font-medium text-xs ml-1.5`}
            style={{
              color:
                selectedChannelId === null ? colors.text.primary : colors.text.secondary,
            }}
          >
            All
          </Text>
        </Pressable>
        {channels
          .filter((ch) => !ch.isOther)
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((channel) => (
            <Pressable
              key={channel.id}
              onPress={() => onChannelChange(channel.id)}
              className="mr-2 px-3 py-1.5 rounded-full flex-row items-center"
              style={{
                backgroundColor:
                  selectedChannelId === channel.id
                    ? colors.accent.secondary
                    : colors.background.tertiary,
              }}
            >
              <Text
                className={`font-medium text-xs`}
                numberOfLines={1}
                style={{
                  color:
                    selectedChannelId === channel.id
                      ? colors.text.primary
                      : colors.text.secondary,
                }}
              >
                {channel.name}
              </Text>
            </Pressable>
          ))}

        {/* Divider */}
        <View
          style={{
            width: 1,
            backgroundColor: colors.background.tertiary,
            marginHorizontal: 6,
          }}
        />

        {/* Duration Chips */}
        {durationFilters.map((filter) => (
          <Pressable
            key={filter.value}
            onPress={() => onDurationChange(filter.value)}
            className="mr-2 px-3 py-1.5 rounded-full flex-row items-center"
            style={{
              backgroundColor:
                selectedDuration === filter.value
                  ? colors.accent.secondary
                  : colors.background.tertiary,
            }}
          >
            <Ionicons
              name={filter.iconName}
              size={14}
              color={
                selectedDuration === filter.value
                  ? colors.text.primary
                  : colors.text.secondary
              }
            />
            <Text
              className={`font-medium text-xs ml-1.5`}
              style={{
                color:
                  selectedDuration === filter.value
                    ? colors.text.primary
                    : colors.text.secondary,
              }}
            >
              {filter.label}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}
