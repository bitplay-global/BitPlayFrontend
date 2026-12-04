import React from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import Svg, { Defs, LinearGradient, Stop, Text as SvgText } from 'react-native-svg';

/** BitPlay brand colours shared by the in-house games. */
export const BRAND = {
  bg: '#0A0A1A',
  text: '#F8FAFC',
  cyan: '#22D3EE',
  purple: '#A78BFA',
  violet: '#7C3AED',
};

/**
 * Game title in the BitPlay cyan -> purple gradient, with the BitPlay logo
 * above it. SVG text so the gradient needs no MaskedView.
 */
export default function BrandTitle({ title, size = 44 }: { title: string; size?: number }) {
  const h = Math.round(size * 1.25);
  return (
    <View style={s.wrap} accessible accessibilityRole="header" accessibilityLabel={title}>
      <View style={s.byline}>
        <Image source={require('../../assets/images/main_app_icon.png')} style={s.logo} />
        <Text style={s.bylineTxt}>BitPlay</Text>
      </View>
      <Svg width="100%" height={h}>
        <Defs>
          <LinearGradient id="bpTitle" x1="0" y1="1" x2="1" y2="0">
            <Stop offset="0" stopColor={BRAND.cyan} />
            <Stop offset="1" stopColor={BRAND.purple} />
          </LinearGradient>
        </Defs>
        <SvgText
          x="50%"
          y={size}
          textAnchor="middle"
          fontSize={size}
          fontWeight="900"
          letterSpacing={3}
          fill="url(#bpTitle)"
        >
          {title}
        </SvgText>
      </Svg>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { alignSelf: 'stretch', alignItems: 'center' },
  byline: { flexDirection: 'row', alignItems: 'center', marginBottom: 2 },
  logo: { width: 24, height: 24, marginRight: 4 },
  bylineTxt: { color: BRAND.text, fontSize: 14, fontWeight: '800', letterSpacing: 0.5, opacity: 0.9 },
});
