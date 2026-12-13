import type { DataInput, DataProviderPlugin } from '@tradejs/types';
import * as plugin from '@tradejs/plugin-trading-economics';

plugin satisfies DataProviderPlugin;
plugin.observeInputs satisfies readonly DataInput[];
