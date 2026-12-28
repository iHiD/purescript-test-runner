module Main where

import Prelude

import Effect (Effect)
import Effect.Class.Console as C
import Effect.Console (log, logShow)
import Maze

greet :: String -> Effect Unit
greet name = log ("Hi " <> name)

main :: Effect Unit
main = do
  logShow 1
  move
  greet "a"
  logShow 2
  C.log "class"
  C.logShow true
