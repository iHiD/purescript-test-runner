module Main where

import Prelude

import Effect (Effect)
import Effect.Exception (throw)
import Maze

check :: Int -> Effect Unit
check n = do
  move
  when (n == 2) do
    throw "too far"

main :: Effect Unit
main = do
  check 1
  check 2
