import React from 'react';
import { useTranslation } from 'react-i18next';
import { directionalIconName } from '../../i18n/direction';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { SvgXml } from 'react-native-svg';

import { iconDocument, type IconName } from '../icons';

// One icon component for the whole app. It draws the design's own geometry
// (design-system/icons.ts) and never picks a colour of its own - the caller
// passes a theme colour, and every shape strokes `currentColor`.
//
// Any other name still renders, through Material Icons, and that is deliberate:
// fourteen files outside this directory pass Material names today, so without
// the fallback adopting this component would be one atomic repo-wide edit
// instead of a screen at a time. As each screen switches to a design name it
// gets the design's shape; until then it keeps the icon it already had.
// ponytail: the fallback is migration scaffolding. Delete it - and narrow
// `name` to IconName - once no caller passes a Material name.
export function Icon({
  name,
  size,
  color,
  testID,
}: {
  name: IconName | (string & {});
  size: number;
  color: string;
  testID?: string;
}) {
  const { i18n } = useTranslation();
  const directed = directionalIconName(name, i18n.language === 'ar');
  const document = iconDocument[directed as IconName];
  if (!document) {
    return <MaterialIcons color={color} name={directed as never} size={size} testID={testID} />;
  }
  return <SvgXml color={color} height={size} testID={testID} width={size} xml={document} />;
}
