module Maze where

import Prelude

import Effect (Effect)
import Interop as Interop

move :: Effect Unit
move = unit <$ Interop.exec "move" []

turnLeft :: Effect Unit
turnLeft = unit <$ Interop.exec "turn_left" []

turnRight :: Effect Unit
turnRight = unit <$ Interop.exec "turn_right" []

canMove :: Effect Boolean
canMove = (_ == "true") <$> Interop.exec "can_move" []

canTurnLeft :: Effect Boolean
canTurnLeft = (_ == "true") <$> Interop.exec "can_turn_left" []

canTurnRight :: Effect Boolean
canTurnRight = (_ == "true") <$> Interop.exec "can_turn_right" []
