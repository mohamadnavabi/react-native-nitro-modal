import { View, type ViewProps } from 'react-native';

export function NitroModalFooter(props: ViewProps) {
  return <View {...props} nativeID="nitro-modal-footer" collapsable={false} />;
}
