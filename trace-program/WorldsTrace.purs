-- The tracer that trace-program/rewrite.mjs calls from a copy of Main.purs.
module WorldsTrace (line, lineAt, lineM, params, paramsM, bound, boundM) where

import Prelude

-- Reports that a line is about to run, as in `let _ = WorldsTrace.line 7 in body`.
foreign import line :: Int -> Unit

-- Reports a line, then gives back the statement after the `$`, as in `WorldsTrace.lineAt 7 $ move`.
foreign import lineAt :: forall a. Int -> a -> a

-- Reports each of a function's parameters, by name, as in `WorldsTrace.params 7 { n, acc }`.
foreign import params :: forall r. Int -> Record r -> Unit

-- Reports a value bound to a name, and gives it back.
foreign import bound :: forall a. Int -> String -> a -> a

-- Reports the value an action gives, when it runs, as in `x <- WorldsTrace.boundM 7 "x" $ canMove`.
boundM :: forall f a. Functor f => Int -> String -> f a -> f a
boundM n name = map (bound n name)

-- Reports a line when the action after the `\_ ->` runs, as in `WorldsTrace.lineM 7 \_ -> move`.
lineM :: forall m a. Bind m => Applicative m => Int -> (Unit -> m a) -> m a
lineM n f = pure unit >>= \_ -> let _ = line n in f unit

-- Reports a function's parameters when the do block after the `\_ ->` runs.
paramsM :: forall m r a. Bind m => Applicative m => Int -> Record r -> (Unit -> m a) -> m a
paramsM n record f = pure unit >>= \_ -> let _ = params n record in f unit
