module Main where

import Prelude

import Effect (Effect)
import Effect.Console (log)
import Maze (canMove, move, turnLeft)

main :: Effect Unit
main = do
  move
  turnLeft
  ahead <- canMove
  when ahead do
    move
  log "Finished"
