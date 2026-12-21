import React from 'react'
import { createPortal } from 'react-dom'
import { createVoiceControls } from '@miorin/dsh-voice-dictation/react'
import { PRIMITIVES } from './primitives'

export const { VoiceControls, useVoiceDictation } = createVoiceControls(React, PRIMITIVES, createPortal)
