import React from 'react'
import { createPortal } from '@miorin/dsh-client-micro-ui/portal'
import { createVoiceControls } from '@miorin/dsh-voice-dictation/react'
import { PRIMITIVES } from './primitives'

export const { VoiceControls, useVoiceDictation } = createVoiceControls(React, PRIMITIVES, createPortal)
