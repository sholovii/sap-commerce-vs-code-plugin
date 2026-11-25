// Commands the server puts into code lenses and hovers; the client implements them.
import type { Location as CoreLocation } from '@vscode-hybris/core';
import type { Command, Location } from 'vscode-languageserver';
import { toUri } from '../lsp';

/** Client command: opens one location, or shows several in a peek view. */
export const SHOW_LOCATIONS = 'hybris.showLocations';

export function showLocationsCommand(title: string, from: CoreLocation, locations: Location[]): Command {
  return { title, command: SHOW_LOCATIONS, arguments: [toUri(from.file), from.range.start, locations] };
}
